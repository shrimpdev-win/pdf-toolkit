use crate::pdf_engine::Outcome;
use flate2::{Compression, bufread::ZlibDecoder, write::ZlibEncoder};
use lopdf::{Document, Object, Stream};
use std::io::{Read, Write};

const MAX: usize = 128 * 1024 * 1024;
struct Rows {
    width: u32,
    black: bool,
    data: Vec<u8>,
}
impl hayro_ccitt::Decoder for Rows {
    fn push_row(&mut self, changes: &[u32]) {
        let mut at = 0;
        let mut black = false;
        let mut byte = 0;
        for end in changes.iter().copied().chain([self.width]) {
            for x in at..end.min(self.width) {
                if black == self.black {
                    byte |= 128 >> (x % 8);
                }
                if x % 8 == 7 {
                    self.data.push(byte);
                    byte = 0;
                }
            }
            at = end;
            black = !black;
        }
        if !self.width.is_multiple_of(8) {
            self.data.push(byte);
        }
    }
}

// A bilevel filter is replaced only by a smaller, lossless, one-bit Flate stream.
// Restrict this to self-contained images with explicit dimensions and polarity.
fn bilevel(s: &Stream, filter: &[u8]) -> Option<Vec<u8>> {
    let d = &s.dict;
    if d.get(b"Subtype").ok()?.as_name().ok()? != b"Image"
        || d.get(b"BitsPerComponent").ok()?.as_i64().ok()? != 1
    {
        return None;
    }
    let w = u32::try_from(d.get(b"Width").ok()?.as_i64().ok()?).ok()?;
    let h = u32::try_from(d.get(b"Height").ok()?.as_i64().ok()?).ok()?;
    if w == 0 || h == 0 || u64::from(w) * u64::from(h) > 32_000_000 || w > 65535 || h > 65535 {
        return None;
    }
    let len = (w.div_ceil(8) * h) as usize;
    let mut packed = Vec::with_capacity(len);
    match filter {
        b"JBIG2Decode" if !d.has(b"DecodeParms") => {
            let settings = hayro_jbig2::DecodeSettings {
                strict: true,
                memory_limit: Some(MAX),
                cancel: None,
            };
            let page = hayro_jbig2::Page::new_embedded(&s.content, None, &settings).ok()?;
            if (page.width(), page.height()) != (w, h) {
                return None;
            }
            let pixels = page.decode().ok()?.data_u8().ok()?;
            for row in pixels.chunks_exact(w as usize) {
                for group in row.chunks(8) {
                    packed.push(
                        group
                            .iter()
                            .enumerate()
                            .fold(0, |bits, (i, p)| bits | ((p & 128) >> i)),
                    );
                }
            }
        }
        b"CCITTFaxDecode" => {
            let p = d.get(b"DecodeParms").ok()?.as_dict().ok()?;
            if p.get(b"K").ok()?.as_i64().ok()? >= 0
                || p.get(b"Columns").ok()?.as_i64().ok()? != i64::from(w)
                || p.get(b"Rows").ok()?.as_i64().ok()? != i64::from(h)
            {
                return None;
            }
            let flag = |key: &[u8], default: bool| match p.get(key) {
                Ok(v) => v.as_bool().ok(),
                Err(_) => Some(default),
            };
            let mut rows = Rows {
                width: w,
                black: flag(b"BlackIs1", false)?,
                data: packed,
            };
            let settings = hayro_ccitt::DecodeSettings {
                columns: w,
                rows: h,
                end_of_block: flag(b"EndOfBlock", true)?,
                end_of_line: flag(b"EndOfLine", false)?,
                rows_are_byte_aligned: flag(b"EncodedByteAlign", false)?,
                encoding: hayro_ccitt::EncodingMode::Group4,
                strict: true,
                cancel: None,
            };
            hayro_ccitt::decode(&s.content, &mut rows, &settings).ok()?;
            packed = rows.data;
        }
        _ => return None,
    }
    (packed.len() == len).then_some(packed)
}

fn smaller(s: &Stream) -> Option<(Vec<u8>, bool)> {
    if s.content.len() < 32 || s.content.len() > MAX || s.dict.has(b"F") || !s.allows_compression {
        return None;
    }
    let mut zip = ZlibEncoder::new(Vec::new(), Compression::best());
    let mut keep_params = false;
    if s.dict.has(b"Filter") {
        match s.filters().ok()?.as_slice() {
            [b"FlateDecode" | b"Fl"] => {
                // Recompress the predictor bytes verbatim, before PNG/TIFF prediction.
                let mut decoder = ZlibDecoder::new(s.content.as_slice());
                if std::io::copy(&mut decoder.by_ref().take(MAX as u64 + 1), &mut zip).ok()?
                    > MAX as u64
                    || !decoder.get_ref().is_empty()
                {
                    return None;
                }
                keep_params = true;
            }
            [filter] => zip.write_all(&bilevel(s, filter)?).ok()?,
            _ => return None,
        }
    } else {
        zip.write_all(&s.content).ok()?;
    }
    let out = zip.finish().ok()?;
    (out.len() + if s.dict.has(b"Filter") { 0 } else { 21 } < s.content.len())
        .then_some((out, keep_params))
}

pub(super) fn recompress(doc: &mut Document, check: &dyn Fn() -> Outcome<()>) -> Outcome<()> {
    for object in doc.objects.values_mut() {
        check()?;
        if let Object::Stream(stream) = object
            && let Some((data, keep_params)) = smaller(stream)
        {
            if !keep_params {
                stream.dict.remove(b"DecodeParms");
                stream.dict.set("Filter", "FlateDecode");
            }
            stream.set_content(data);
        }
    }
    Ok(())
}
