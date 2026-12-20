#[path = "catalog.rs"]
mod catalog;
use crate::models::*;
use lopdf::{Dictionary, Document, Object, ObjectId, dictionary};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    path::Path,
};

pub type Outcome<T> = Result<T, String>;

pub(crate) fn read_document(path: &str, password: Option<&str>) -> Outcome<Document> {
    if crate::picture::is_image(path) {
        return Ok(crate::picture::document(
            crate::picture::read(path)?,
            ImagePageFit::A4,
        ));
    }
    checked_document(match password {
        Some(p) => Document::load_with_password(path, p),
        None => Document::load(path),
    })
}

fn checked_document(loaded: lopdf::Result<Document>) -> Outcome<Document> {
    let doc = loaded.map_err(|e| {
        crate::i18n::tr_fmt!("PDF를 읽을 수 없습니다: {e}", "Could not read the PDF: {e}")
    })?;
    if doc.is_encrypted() && doc.encryption_state.is_none() {
        return Err(crate::i18n::tr(
            "암호가 필요한 PDF입니다. 비밀번호를 확인해 주세요.",
            "This PDF requires a password. Please check the password.",
        )
        .into());
    }
    Ok(doc)
}

fn inherited<'a>(doc: &'a Document, mut id: ObjectId, key: &[u8]) -> Option<&'a Object> {
    let mut visited = HashSet::new();
    while visited.insert(id) {
        let dict = doc.get_dictionary(id).ok()?;
        if let Ok(value) = dict.get(key) {
            return Some(value);
        }
        id = dict.get(b"Parent").ok()?.as_reference().ok()?;
    }
    None
}

fn resolved<'a>(doc: &'a Document, value: &'a Object) -> Option<&'a Object> {
    doc.dereference(value).ok().map(|(_, obj)| obj)
}

fn inherited_rotation(doc: &Document, id: ObjectId) -> i32 {
    inherited(doc, id, b"Rotate")
        .and_then(|o| resolved(doc, o))
        .and_then(|o| o.as_i64().ok())
        .unwrap_or(0)
        .rem_euclid(360) as i32
}

fn blank_suspect(doc: &Document, page: ObjectId) -> bool {
    // A tiny stream can still draw text, a rectangle or an entire scanned page.
    if doc.get_dictionary(page).is_ok_and(|d| d.has(b"Annots")) {
        return false;
    }
    let Ok(bytes) = doc.get_page_content_with_limit(page, 256) else {
        return false;
    };
    lopdf::content::Content::decode(&bytes).is_ok_and(|c| {
        c.operations.iter().all(|op| {
            matches!(
                op.operator.as_str(),
                "q" | "Q"
                    | "cm"
                    | "BT"
                    | "ET"
                    | "Tf"
                    | "Td"
                    | "Tm"
                    | "n"
                    | "w"
                    | "RG"
                    | "rg"
                    | "g"
                    | "G"
                    | "BMC"
                    | "BDC"
                    | "EMC"
            )
        })
    })
}

fn metadata(doc: &Document) -> Outcome<Vec<InspectPageMeta>> {
    let mut pages = Vec::new();
    for (page_number, id) in doc.get_pages() {
        let media = inherited(doc, id, b"MediaBox")
            .and_then(|o| resolved(doc, o))
            .and_then(|o| o.as_array().ok())
            .ok_or_else(|| {
                crate::i18n::tr(
                    "페이지의 MediaBox를 읽을 수 없습니다.",
                    "Could not read the page MediaBox.",
                )
            })?;
        let coord = |i| {
            media
                .get(i)
                .and_then(|o| resolved(doc, o))
                .and_then(|o| o.as_float().ok())
                .ok_or_else(|| {
                    crate::i18n::tr(
                        "페이지 좌표가 올바르지 않습니다.",
                        "The page coordinates are invalid.",
                    )
                })
        };
        pages.push(InspectPageMeta {
            page_number,
            rotation: inherited_rotation(doc, id),
            width_pt: (coord(2)? - coord(0)?).abs(),
            height_pt: (coord(3)? - coord(1)?).abs(),
            is_blank_suspect: blank_suspect(doc, id),
        });
    }
    if pages.is_empty() {
        return Err(crate::i18n::tr(
            "읽을 수 있는 PDF 페이지가 없습니다.",
            "The PDF has no readable pages.",
        )
        .into());
    }
    Ok(pages)
}

pub fn inspect_pdf(path: String, password: Option<&str>) -> InspectPdfResult {
    let mut info = InspectPdfResult {
        name: Path::new(&path)
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        size_bytes: fs::metadata(&path).map(|m| m.len()).unwrap_or(0),
        pages: 0,
        source_type: SourceType::Pdf,
        status: DocStatus::Corrupt,
        error_message: None,
        page_meta: Vec::new(),
        path,
    };
    if crate::picture::is_image(&info.path) {
        info.source_type = SourceType::Image;
        match crate::picture::read(&info.path) {
            Ok(img) => {
                info.status = DocStatus::Ok;
                info.pages = 1;
                info.page_meta.push(InspectPageMeta {
                    page_number: 1,
                    rotation: 0,
                    width_pt: img.width() as f32 * 0.75,
                    height_pt: img.height() as f32 * 0.75,
                    is_blank_suspect: false,
                });
            }
            Err(e) => info.error_message = Some(e),
        }
        return info;
    }
    let doc = match password {
        Some(p) => Document::load_with_password(&info.path, p),
        None => Document::load(&info.path),
    };
    match doc {
        Ok(doc) if doc.is_encrypted() && doc.encryption_state.is_none() => {
            info.status = DocStatus::Locked;
            info.error_message = Some(
                if password.is_some() {
                    crate::i18n::tr(
                        "PDF 비밀번호가 맞지 않습니다.",
                        "The PDF password is incorrect.",
                    )
                } else {
                    crate::i18n::tr(
                        "암호로 보호된 PDF입니다.",
                        "This PDF is password-protected.",
                    )
                }
                .into(),
            );
        }
        Ok(doc) => match metadata(&doc) {
            Ok(pages) => {
                info.status = DocStatus::Ok;
                info.pages = pages.len();
                info.page_meta = pages;
            }
            Err(e) => info.error_message = Some(e),
        },
        Err(lopdf::Error::InvalidPassword) => {
            info.status = DocStatus::Locked;
            info.error_message = Some(
                crate::i18n::tr(
                    "PDF 비밀번호가 맞지 않습니다.",
                    "The PDF password is incorrect.",
                )
                .into(),
            );
        }
        Err(e) => {
            info.error_message = Some(crate::i18n::tr_fmt!(
                "PDF를 읽을 수 없습니다: {e}",
                "Could not read the PDF: {e}"
            ))
        }
    }
    info
}

pub struct Source {
    document: Document,
    pages: BTreeMap<u32, ObjectId>,
}

impl Source {
    pub fn from_bytes(bytes: &[u8], password: Option<&str>) -> Outcome<Self> {
        let options = lopdf::LoadOptions {
            password: password.map(str::to_owned),
            ..Default::default()
        };
        let document = checked_document(Document::load_mem_with_options(bytes, options))?;
        Ok(Self::new(document))
    }

    fn new(document: Document) -> Self {
        Self {
            pages: document.get_pages(),
            document,
        }
    }

    pub fn page_count(&self) -> usize {
        self.pages.len()
    }

    pub fn into_document(self) -> Document {
        self.document
    }

    pub fn was_encrypted(&self) -> bool {
        self.document.was_encrypted() || self.document.is_encrypted()
    }

    pub fn page_rotation(&self, number: u32) -> Option<i32> {
        self.pages
            .get(&number)
            .map(|&id| inherited_rotation(&self.document, id))
    }
}

pub fn load_sources(
    fit: ImagePageFit,
    pages: &[PageSpecInput],
    check: &dyn Fn() -> Outcome<()>,
) -> Outcome<HashMap<String, Source>> {
    let mut sources = HashMap::new();
    for spec in pages {
        check()?;
        if !sources.contains_key(&spec.doc_path) {
            let document = if crate::picture::is_image(&spec.doc_path) {
                crate::picture::document(crate::picture::read(&spec.doc_path)?, fit)
            } else {
                read_document(&spec.doc_path, spec.password.as_deref())?
            };
            sources.insert(spec.doc_path.clone(), Source::new(document));
        }
    }
    Ok(sources)
}

// Reserve IDs before following references. This preserves shared resources and cyclic
// annotation references, and prevents links to omitted pages importing their page tree.
struct Importer<'a> {
    source: &'a Document,
    ids: HashMap<ObjectId, ObjectId>,
    pending: Vec<(ObjectId, ObjectId)>,
}

impl Importer<'_> {
    fn remap(&mut self, value: &mut Object, out: &mut Document) {
        match value {
            Object::Reference(id) => {
                if let Some(mapped) = self.ids.get(id) {
                    *id = *mapped;
                    return;
                }
                let Some(original) = self.source.objects.get(id) else {
                    *value = Object::Null;
                    return;
                };
                if original.as_dict().ok().is_some_and(|d| {
                    d.has_type(b"Page") || d.has_type(b"Pages") || d.has_type(b"Catalog")
                }) {
                    *value = Object::Null;
                } else {
                    let new_id = out.new_object_id();
                    self.pending.push((*id, new_id));
                    self.ids.insert(*id, new_id);
                    *id = new_id;
                }
            }
            Object::Array(items) => {
                for item in items {
                    self.remap(item, out);
                }
            }
            Object::Dictionary(dict) => self.remap_dict(dict, out),
            Object::Stream(stream) => self.remap_dict(&mut stream.dict, out),
            _ => {}
        }
    }

    fn remap_dict(&mut self, dict: &mut Dictionary, out: &mut Document) {
        for (_, value) in dict.iter_mut() {
            self.remap(value, out);
        }
    }
}

pub fn build_document_from_pages(
    specs: &[PageSpecInput],
    sources: &HashMap<String, Source>,
    check: &dyn Fn() -> Outcome<()>,
) -> Outcome<Document> {
    let mut out = Document::with_version("1.7");
    let parent = out.new_object_id();
    let mut kids = Vec::with_capacity(specs.len());
    let mut groups: BTreeMap<&str, Vec<(&PageSpecInput, ObjectId)>> = BTreeMap::new();
    for spec in specs {
        let id = out.new_object_id();
        kids.push(Object::Reference(id));
        groups.entry(&spec.doc_path).or_default().push((spec, id));
    }
    let mut catalog = catalog::Catalog::default();
    for (path, group) in groups {
        let source = sources
            .get(path)
            .ok_or_else(|| crate::i18n::tr("원본 PDF가 없습니다.", "The source PDF is missing."))?;
        let mut import = Importer {
            source: &source.document,
            ids: HashMap::new(),
            pending: Vec::new(),
        };
        let mut selected = Vec::new();
        for (spec, id) in group {
            let original = *source.pages.get(&spec.page_number).ok_or_else(|| {
                crate::i18n::tr(
                    "페이지 번호가 PDF 범위를 벗어났습니다.",
                    "The page number is outside the PDF page range.",
                )
            })?;
            import.ids.entry(original).or_insert(id);
            selected.push((spec, original, id));
        }
        catalog.import(&mut import, &mut out, &selected, specs);
        for (spec, original, id) in selected {
            check()?;
            let mut dict = source
                .document
                .get_dictionary(original)
                .map_err(|e| e.to_string())?
                .clone();
            dict.remove(b"Parent");
            for key in [b"Resources".as_slice(), b"MediaBox", b"CropBox"] {
                if let Some(value) = inherited(&source.document, original, key) {
                    dict.set(key, value.clone());
                }
            }
            if !dict.has(b"MediaBox") {
                return Err(crate::i18n::tr(
                    "페이지의 MediaBox가 없습니다.",
                    "The page has no MediaBox.",
                )
                .into());
            }
            dict.set("Rotate", rotation(spec.rotation)?);
            import.remap_dict(&mut dict, &mut out);
            dict.set("Parent", parent);
            out.objects.insert(id, Object::Dictionary(dict));
        }
        while let Some((original, id)) = import.pending.pop() {
            check()?;
            let mut object = source.document.objects[&original].clone();
            import.remap(&mut object, &mut out);
            out.objects.insert(id, object);
        }
    }
    out.objects.insert(
        parent,
        dictionary! {"Type"=>"Pages","Kids"=>kids,"Count"=>specs.len() as i64}.into(),
    );
    let root = out.add_object(dictionary! {"Type"=>"Catalog","Pages"=>parent});
    out.trailer.set("Root", root);
    catalog.finish(&mut out, root);
    out.prune_objects();
    Ok(out)
}

pub fn rotation(value: i32) -> Outcome<i32> {
    if value % 90 == 0 {
        Ok(value.rem_euclid(360))
    } else {
        Err(crate::i18n::tr(
            "회전각은 90도의 배수여야 합니다.",
            "Rotation must be a multiple of 90 degrees.",
        )
        .into())
    }
}
