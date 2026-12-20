use crate::{
    compression::jpeg_bytes,
    models::*,
    pdf_engine::{Outcome, rotation},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use image::DynamicImage;
use std::io::Cursor;

pub enum Resolution {
    Width(u32),
    UnrotatedWidth(u32),
    Dpi(u16),
}

pub struct RenderedPage {
    pub bytes: Vec<u8>,
    pub rotation: i32,
    // Visible, already rotated dimensions in PDF points, independent of output DPI.
    pub visible_size_pt: (f32, f32),
}

#[cfg(windows)]
mod native {
    use super::*;
    use windows::{
        Data::Pdf::{PdfDocument, PdfPageRenderOptions},
        Graphics::Imaging::BitmapEncoder,
        Storage::{
            StorageFile,
            Streams::{DataReader, DataWriter, InMemoryRandomAccessStream},
        },
        Win32::{
            Foundation::RPC_E_CHANGED_MODE,
            System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize, RoUninitialize},
        },
        core::HSTRING,
    };

    pub struct Apartment {
        should_uninit: bool,
        _thread_bound: std::marker::PhantomData<std::rc::Rc<()>>,
    }
    impl Apartment {
        pub fn new() -> Outcome<Self> {
            let should_uninit = match unsafe { RoInitialize(RO_INIT_MULTITHREADED) } {
                Ok(()) => true,
                Err(e) if e.code() == RPC_E_CHANGED_MODE => false,
                Err(e) => return Err(err(e)),
            };
            Ok(Self {
                should_uninit,
                _thread_bound: std::marker::PhantomData,
            })
        }
    }
    impl Drop for Apartment {
        fn drop(&mut self) {
            if self.should_uninit {
                unsafe { RoUninitialize() }
            }
        }
    }
    fn err(e: windows::core::Error) -> String {
        crate::i18n::tr_fmt!(
            "Windows PDF 렌더링 실패: {e}",
            "Windows PDF rendering failed: {e}"
        )
    }
    pub struct NativePdf(PdfDocument);
    impl NativePdf {
        pub fn open(path: &str, password: Option<&str>) -> Outcome<Self> {
            let path = std::path::absolute(path).map_err(|e| e.to_string())?;
            let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(path.as_os_str()))
                .and_then(|op| op.get())
                .map_err(err)?;
            let op = match password {
                Some(p) => PdfDocument::LoadFromFileWithPasswordAsync(&file, &HSTRING::from(p)),
                None => PdfDocument::LoadFromFileAsync(&file),
            };
            match op.and_then(|op| op.get()) {
                Ok(pdf) => Ok(Self(pdf)),
                Err(e) if password.is_some() => {
                    // Some WinRT versions cannot authenticate AES-256. Authenticate
                    // with lopdf and give the renderer an in-memory plaintext stream.
                    let mut doc = crate::pdf_engine::read_document(
                        path.to_str().ok_or("Invalid PDF path")?,
                        password,
                    )?;
                    if !doc.was_encrypted() {
                        return Err(err(e));
                    }
                    let bytes = crate::adaptive::serialize(&mut doc)?;
                    let stream = InMemoryRandomAccessStream::new().map_err(err)?;
                    let writer = DataWriter::CreateDataWriter(&stream).map_err(err)?;
                    writer.WriteBytes(&bytes).map_err(err)?;
                    let written = writer.StoreAsync().and_then(|op| op.get()).map_err(err)?;
                    if written as usize != bytes.len() {
                        return Err(err(e));
                    }
                    writer.DetachStream().map_err(err)?;
                    stream.Seek(0).map_err(err)?;
                    PdfDocument::LoadFromStreamAsync(&stream)
                        .and_then(|op| op.get())
                        .map(Self)
                        .map_err(err)
                }
                Err(e) => Err(err(e)),
            }
        }
        pub fn page_count(&self) -> Outcome<u32> {
            self.0.PageCount().map_err(err)
        }
        pub fn render(&self, number: u32, resolution: Resolution) -> Outcome<RenderedPage> {
            if number == 0 || number > self.page_count()? {
                return Err(crate::i18n::tr(
                    "페이지 번호가 PDF 범위를 벗어났습니다.",
                    "The page number is outside the PDF page range.",
                )
                .into());
            }
            let page = self.0.GetPage(number - 1).map_err(err)?;
            let size = page.Size().map_err(err)?;
            let (w, h) = (f64::from(size.Width), f64::from(size.Height));
            if !w.is_finite() || !h.is_finite() || w <= 0. || h <= 0. {
                return Err(crate::i18n::tr(
                    "페이지 크기를 읽을 수 없습니다.",
                    "Could not read the page size.",
                )
                .into());
            }
            let rot = page.Rotation().map_err(err)?.0 * 90;
            let width = match resolution {
                Resolution::UnrotatedWidth(n) if rot % 180 != 0 => (f64::from(n) * w / h).round(),
                Resolution::UnrotatedWidth(n) => f64::from(n),
                Resolution::Width(n) => f64::from(n),
                Resolution::Dpi(d) => (w * f64::from(d) / 96.).round().max(1.),
            };
            let height = (width * h / w).round().max(1.);
            if width < 1. || width > 32767. || height > 32767. || width * height > 48_000_000. {
                return Err(crate::i18n::tr(
                    "렌더링할 이미지 크기가 Windows 처리 범위를 벗어났습니다.",
                    "The image size to render is outside the range Windows can handle.",
                )
                .into());
            }
            let options = PdfPageRenderOptions::new().map_err(err)?;
            options.SetDestinationWidth(width as u32).map_err(err)?;
            options.SetDestinationHeight(height as u32).map_err(err)?;
            // Use uncompressed pixels when the caller will immediately re-encode.
            let codec = match resolution {
                Resolution::UnrotatedWidth(0..=400) | Resolution::Dpi(_) => {
                    BitmapEncoder::BmpEncoderId()
                }
                _ => BitmapEncoder::PngEncoderId(),
            };
            options
                .SetBitmapEncoderId(codec.map_err(err)?)
                .map_err(err)?;
            let stream = InMemoryRandomAccessStream::new().map_err(err)?;
            page.RenderWithOptionsToStreamAsync(&stream, &options)
                .and_then(|op| op.get())
                .map_err(err)?;
            page.Close().map_err(err)?;
            let len = u32::try_from(stream.Size().map_err(err)?).map_err(|_| {
                crate::i18n::tr(
                    "렌더링 이미지가 너무 큽니다.",
                    "The rendered image is too large.",
                )
            })?;
            let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0).map_err(err)?)
                .map_err(err)?;
            let read = reader.LoadAsync(len).and_then(|op| op.get()).map_err(err)?;
            if read != len {
                return Err(crate::i18n::tr(
                    "렌더링 이미지가 중간에 끝났습니다.",
                    "The rendered image ended unexpectedly.",
                )
                .into());
            }
            let mut bytes = vec![0; len as usize];
            reader.ReadBytes(&mut bytes).map_err(err)?;
            Ok(RenderedPage {
                bytes,
                rotation: rot,
                visible_size_pt: (size.Width * 0.75, size.Height * 0.75),
            })
        }
    }
}

#[cfg(not(windows))]
mod native {
    use super::*;
    fn unsupported() -> String {
        crate::i18n::tr(
            "PDF 렌더링에는 Windows 10 이상이 필요합니다.",
            "PDF rendering requires Windows 10 or later.",
        )
        .into()
    }
    pub struct Apartment;
    impl Apartment {
        pub fn new() -> Outcome<Self> {
            Err(unsupported())
        }
    }
    pub struct NativePdf;
    impl NativePdf {
        pub fn open(_: &str, _: Option<&str>) -> Outcome<Self> {
            Err(unsupported())
        }
        pub fn render(&self, _: u32, _: Resolution) -> Outcome<RenderedPage> {
            Err(unsupported())
        }
        pub fn page_count(&self) -> Outcome<u32> {
            Err(unsupported())
        }
    }
}
pub use native::{Apartment, NativePdf};

pub(crate) fn data_url(mime: &str, bytes: &[u8]) -> String {
    format!("data:image/{mime};base64,{}", STANDARD.encode(bytes))
}
pub fn preview(req: RenderPageRequest) -> Outcome<RenderPageResult> {
    if crate::picture::is_image(&req.path) {
        return image_preview(&req);
    }
    let _apartment = Apartment::new()?;
    let pdf = NativePdf::open(&req.path, req.password.as_deref())?;
    preview_pdf(&pdf, &req)
}

pub fn preview_pdf(pdf: &NativePdf, req: &RenderPageRequest) -> Outcome<RenderPageResult> {
    // The board and lightbox apply the editable absolute rotation to this bitmap.
    let page = pdf.render(
        req.page_number,
        Resolution::UnrotatedWidth(req.max_width_px),
    )?;
    let intrinsic = page.rotation;
    let mut bytes = page.bytes;
    if req.max_width_px <= 400 {
        let rgb = oriented(&bytes, -intrinsic)?.into_rgb8();
        return Ok(RenderPageResult {
            data_url: data_url("jpeg", &jpeg_bytes(&rgb, 82, None)?),
            width_px: rgb.width(),
            height_px: rgb.height(),
        });
    }
    if intrinsic != 0 {
        let img = oriented(&bytes, -intrinsic)?;
        bytes.clear();
        img.write_to(&mut Cursor::new(&mut bytes), image::ImageFormat::Png)
            .map_err(|e| e.to_string())?;
    }
    let (width_px, height_px) =
        image::ImageReader::with_format(Cursor::new(&bytes), image::ImageFormat::Png)
            .into_dimensions()
            .map_err(|e| e.to_string())?;
    Ok(RenderPageResult {
        data_url: data_url("png", &bytes),
        width_px,
        height_px,
    })
}
pub use crate::candidate::{compare, release_candidates};
impl ImageFormat {
    pub fn ext(self) -> &'static str {
        match self {
            Self::Jpg => "jpg",
            Self::Png => "png",
        }
    }
}

pub fn oriented(bytes: &[u8], delta: i32) -> Outcome<DynamicImage> {
    let img = image::load_from_memory(bytes).map_err(|e| e.to_string())?;
    Ok(match delta.rem_euclid(360) {
        90 => img.rotate90(),
        180 => img.rotate180(),
        270 => img.rotate270(),
        _ => img,
    })
}

pub fn export_bytes(
    pdf: &NativePdf,
    page: u32,
    absolute_rotation: i32,
    format: ImageFormat,
    dpi: ImageDpi,
) -> Outcome<Vec<u8>> {
    let dpi = u16::from(dpi);
    let rendered = pdf.render(page, Resolution::Dpi(dpi))?;
    let rgb = oriented(
        &rendered.bytes,
        rotation(absolute_rotation)? - rendered.rotation,
    )?
    .into_rgb8();
    encode(&rgb, format, dpi)
}

fn encode(rgb: &image::RgbImage, format: ImageFormat, dpi: u16) -> Outcome<Vec<u8>> {
    if format == ImageFormat::Jpg {
        return jpeg_bytes(rgb, 90, Some(dpi));
    }
    let ppm = (f64::from(dpi) / 0.0254).round() as u32;
    let mut bytes = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut bytes, rgb.width(), rgb.height());
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_pixel_dims(Some(png::PixelDimensions {
            xppu: ppm,
            yppu: ppm,
            unit: png::Unit::Meter,
        }));
        let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
        writer
            .write_image_data(rgb.as_raw())
            .map_err(|e| e.to_string())?;
        writer.finish().map_err(|e| e.to_string())?;
    }
    Ok(bytes)
}

pub fn image_bitmap(req: &RenderPageRequest) -> Outcome<image::RgbImage> {
    if req.page_number != 1 {
        return Err("Invalid image page".into());
    }
    let img = crate::picture::read(&req.path)?;
    let width = req.max_width_px.clamp(1, 2400);
    let height = ((u64::from(width) * u64::from(img.height())) / u64::from(img.width())).max(1);
    if height > 32767 || u64::from(width) * height > 48_000_000 {
        return Err("Image too large".into());
    }
    Ok(image::imageops::resize(
        &img,
        width,
        height as u32,
        image::imageops::FilterType::Triangle,
    ))
}

pub fn image_preview(req: &RenderPageRequest) -> Outcome<RenderPageResult> {
    let img = image_bitmap(req)?;
    Ok(RenderPageResult {
        width_px: img.width(),
        height_px: img.height(),
        data_url: data_url("jpeg", &jpeg_bytes(&img, 85, None)?),
    })
}

pub fn export_image(
    spec: &PageSpecInput,
    fit: ImagePageFit,
    format: ImageFormat,
    dpi: ImageDpi,
) -> Outcome<Vec<u8>> {
    if spec.page_number != 1 {
        return Err("Invalid image page".into());
    }
    let dpi = u16::from(dpi);
    let img = crate::picture::canvas(crate::picture::read(&spec.doc_path)?, fit, dpi)?;
    let rotated = match rotation(spec.rotation)? {
        90 => image::imageops::rotate90(&img),
        180 => image::imageops::rotate180(&img),
        270 => image::imageops::rotate270(&img),
        _ => img,
    };
    encode(&rotated, format, dpi)
}
