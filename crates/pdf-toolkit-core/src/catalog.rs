//! Import document-level objects through the same ID map as the page resources.
use super::*;

#[derive(Default)]
pub(super) struct Catalog {
    entries: Dictionary,
    info_source: Option<ObjectId>,
    metadata_source: Option<ObjectId>,
    // The page importer reserves page IDs in output order before grouping by path.
    outlines: BTreeMap<ObjectId, Vec<Bookmark>>,
    labels: HashMap<ObjectId, Dictionary>,
    form: Dictionary,
    resources: Dictionary,
    appearances: Vec<FormAppearance>,
    fields: Vec<Object>,
    field_kids: HashMap<ObjectId, Vec<Object>>,
}

impl Catalog {
    pub(super) fn import(
        &mut self,
        import: &mut Importer<'_>,
        out: &mut Document,
        selected: &[(&PageSpecInput, ObjectId, ObjectId)],
        specs: &[PageSpecInput],
    ) {
        let doc = import.source;
        let Ok(root) = doc.catalog() else { return };
        let (_, _, id) = selected[0];
        let complete = import.ids.len() == selected.len()
            && (root.has(b"AcroForm") || root.has(b"StructTreeRoot") || root.has(b"MarkInfo"))
            && selected.len() == doc.page_iter().count();
        let whole = complete && selected.len() == specs.len();
        // Select the first available metadata in page order, even if e.g. an
        // image occupies the first page and the first PDF comes later.
        if self.info_source.is_none_or(|source| id < source)
            && let Ok(mut info) = doc.trailer.get(b"Info").cloned()
            && resolved(doc, &info).is_some_and(|o| o.as_dict().is_ok())
        {
            import.remap(&mut info, out);
            if let Object::Dictionary(dict) = info {
                info = out.add_object(dict).into();
            }
            out.trailer.set("Info", info);
            self.info_source = Some(id);
        }
        if self.metadata_source.is_none_or(|source| id < source)
            && let Ok(mut value) = root.get(b"Metadata").cloned()
            && resolved(doc, &value).is_some_and(|o| o.as_stream().is_ok())
        {
            import.remap(&mut value, out);
            self.entries.set("Metadata", value);
            self.metadata_source = Some(id);
        }
        // Tagged PDF parent trees require the full set of unique source pages.
        if whole {
            for key in ["StructTreeRoot", "MarkInfo", "Lang"] {
                if let Ok(mut value) = root.get(key.as_bytes()).cloned() {
                    import.remap(&mut value, out);
                    if !matches!(value, Object::Null) {
                        self.entries.set(key, value);
                    }
                }
            }
        }
        if let Ok(tree) = doc.get_dict_in_dict(root, b"Outlines") {
            let names = named_destinations(doc, root);
            let bookmarks = bookmarks(import, tree, &names, &mut HashSet::new(), 0);
            if !bookmarks.is_empty() {
                self.outlines.insert(id, bookmarks);
            }
        }
        if let Ok(tree) = doc.get_dict_in_dict(root, b"PageLabels") {
            let mut ranges = BTreeMap::new();
            for (index, value) in tree_pairs(doc, tree, b"Nums") {
                if let (Ok(start), Ok(label)) = (index.as_i64(), value.as_dict())
                    && start >= 0
                {
                    ranges.insert(start, label);
                }
            }
            for (spec, _, page) in selected {
                let index = i64::from(spec.page_number) - 1;
                if let Some((&start, &label)) = ranges.range(..=index).next_back() {
                    let mut label = label.clone();
                    if label.has(b"S") {
                        let number = label
                            .get_deref(b"St", doc)
                            .and_then(Object::as_i64)
                            .unwrap_or(1)
                            .max(1);
                        label.set("St", number.saturating_add(index - start));
                    }
                    import.remap_dict(&mut label, out);
                    self.labels.insert(*page, label);
                }
            }
        }
        if let Ok(form) = doc.get_dict_in_dict(root, b"AcroForm")
            && let Ok(fields) = form.get_deref(b"Fields", doc).and_then(Object::as_array)
        {
            // A partial export must not retain form values from omitted pages.
            let mut keep = HashSet::new();
            if !complete {
                for (_, page, _) in selected {
                    if let Ok(annotations) = doc
                        .get_dictionary(*page)
                        .and_then(|p| p.get_deref(b"Annots", doc))
                        .and_then(Object::as_array)
                    {
                        for widget in annotations {
                            let mut item = widget;
                            while let Ok(id) = item.as_reference()
                                && keep.insert(id)
                                && let Ok(parent) =
                                    doc.get_dictionary(id).and_then(|d| d.get(b"Parent"))
                            {
                                item = parent;
                            }
                        }
                    }
                }
            }
            let selected_field = |o: &Object| {
                o.as_reference().is_ok_and(|id| {
                    doc.get_dictionary(id).is_ok() && (complete || keep.contains(&id))
                })
            };
            let mut roots: Vec<_> = fields
                .iter()
                .filter(|o| selected_field(o))
                .cloned()
                .collect();
            if roots.is_empty() {
                return;
            }
            if self.fields.is_empty() {
                self.form = form.clone();
                self.form.remove(b"Fields");
                if !whole {
                    self.form.remove(b"DR");
                    self.form.remove(b"CO");
                    self.form.remove(b"XFA");
                }
                import.remap_dict(&mut self.form, out);
            }
            for root in &mut roots {
                import.remap(root, out);
            }
            if !whole {
                let mut appearance = FormAppearance {
                    roots: roots.iter().filter_map(|o| o.as_reference().ok()).collect(),
                    default: form
                        .get_deref(b"DA", doc)
                        .and_then(Object::as_str)
                        .ok()
                        .map(<[u8]>::to_vec),
                    ..Default::default()
                };
                if let Ok(resources) = doc.get_dict_in_dict(form, b"DR") {
                    appearance.merge_resources(resources, &mut self.resources, import, out);
                }
                self.appearances.push(appearance);
            }
            self.fields.extend(roots);
            for &id in &keep {
                let mut field = Object::Reference(id);
                import.remap(&mut field, out);
            }
            for &id in &keep {
                if let Ok(kids) = doc
                    .get_dictionary(id)
                    .and_then(|d| d.get_deref(b"Kids", doc))
                    .and_then(Object::as_array)
                {
                    let mut children: Vec<_> =
                        kids.iter().filter(|o| selected_field(o)).cloned().collect();
                    for kid in &mut children {
                        import.remap(kid, out);
                    }
                    if let Some(&field) = import.ids.get(&id) {
                        self.field_kids.insert(field, children);
                    }
                }
            }
        }
    }

    pub(super) fn finish(mut self, out: &mut Document, root: ObjectId) {
        if !self.outlines.is_empty() {
            let id = out.new_object_id();
            let mut tree = dictionary! { "Type" => "Outlines" };
            write_bookmarks(
                out,
                id,
                &mut tree,
                self.outlines.into_values().flatten().collect(),
            );
            out.objects.insert(id, tree.into());
            self.entries.set("Outlines", id);
        }
        if !self.labels.is_empty() {
            let mut nums = Vec::new();
            let mut default_range = false;
            for (i, id) in out.page_iter().enumerate() {
                let label = match self.labels.remove(&id) {
                    Some(label) => {
                        default_range = false;
                        label
                    }
                    None if default_range => continue,
                    None => {
                        default_range = true;
                        dictionary! { "S" => "D", "St" => i as i64 + 1 }
                    }
                };
                nums.extend([Object::Integer(i as i64), label.into()]);
            }
            self.entries.set("PageLabels", dictionary! {"Nums" => nums});
        }
        if !self.fields.is_empty() {
            if !self.resources.is_empty() {
                self.form.set("DR", self.resources);
            }
            for (id, kids) in self.field_kids {
                if let Ok(field) = out.get_dictionary_mut(id) {
                    field.set("Kids", kids);
                }
            }
            for appearance in self.appearances {
                appearance.apply(out);
            }
            // Merged documents can have independently editable fields with the
            // same name. PDF readers otherwise treat these as one logical field.
            let mut names = HashSet::new();
            for field in &self.fields {
                if let Ok(id) = field.as_reference()
                    && let Ok(name) = out
                        .get_dictionary(id)
                        .and_then(|d| d.get_deref(b"T", out))
                        .and_then(lopdf::decode_text_string)
                    && !names.insert(name.clone())
                    && let Ok(field) = out.get_dictionary_mut(id)
                {
                    let mut n = 2;
                    while !names.insert(format!("{name} ({n})")) {
                        n += 1;
                    }
                    field.set("T", lopdf::text_string(&format!("{name} ({n})")));
                }
            }
            self.form.set("Fields", self.fields);
            self.entries.set("AcroForm", out.add_object(self.form));
        }
        if let Ok(catalog) = out.get_dictionary_mut(root) {
            for (key, value) in self.entries {
                catalog.set(key, value);
            }
        }
    }
}

#[derive(Default)]
struct FormAppearance {
    roots: Vec<ObjectId>,
    default: Option<Vec<u8>>,
    fonts: HashMap<Vec<u8>, Vec<u8>>,
}

impl FormAppearance {
    fn merge_resources(
        &mut self,
        source: &Dictionary,
        dest: &mut Dictionary,
        import: &mut Importer<'_>,
        out: &mut Document,
    ) {
        for (category, value) in source {
            let Some(Object::Dictionary(entries)) = resolved(import.source, value) else {
                if !dest.has(category) {
                    let mut value = value.clone();
                    import.remap(&mut value, out);
                    dest.set(category.clone(), value);
                }
                continue;
            };
            if !dest.has(category) {
                dest.set(category.clone(), Dictionary::new());
            }
            let Ok(target) = dest.get_mut(category).and_then(Object::as_dict_mut) else {
                continue;
            };
            for (name, value) in entries {
                let mut key = name.clone();
                if target.has(name) {
                    if category.as_slice() != b"Font" {
                        continue;
                    }
                    let mut i = target.len();
                    loop {
                        key = format!("FormFont{i}").into_bytes();
                        if !target.has(&key) && !entries.has(&key) {
                            break;
                        }
                        i += 1;
                    }
                    self.fonts.insert(name.clone(), key.clone());
                }
                let mut value = value.clone();
                import.remap(&mut value, out);
                target.set(key, value);
            }
        }
    }

    // Preserve inherited form defaults on root fields. When font names
    // collide, rewrite Tf operands in explicit descendant appearances too.
    fn apply(&self, doc: &mut Document) {
        let mut stack: Vec<_> = self.roots.iter().map(|&id| (id, true)).collect();
        let mut seen = HashSet::new();
        while let Some((id, root)) = stack.pop() {
            if !seen.insert(id) {
                continue;
            }
            let Ok(field) = doc.get_dictionary(id) else {
                continue;
            };
            if !self.fonts.is_empty()
                && let Ok(kids) = field.get_deref(b"Kids", doc).and_then(Object::as_array)
            {
                stack.extend(
                    kids.iter()
                        .filter_map(|o| o.as_reference().ok().map(|id| (id, false))),
                );
            }
            let Some(da) = field
                .get_deref(b"DA", doc)
                .and_then(Object::as_str)
                .ok()
                .or(if root { self.default.as_deref() } else { None })
            else {
                continue;
            };
            let mut bytes = da.to_vec();
            if !self.fonts.is_empty()
                && let Ok(mut content) = lopdf::content::Content::decode(da)
            {
                for op in &mut content.operations {
                    if op.operator == "Tf"
                        && let Some(Object::Name(font)) = op.operands.first_mut()
                        && let Some(key) = self.fonts.get(font)
                    {
                        font.clone_from(key);
                    }
                }
                if let Ok(encoded) = content.encode() {
                    bytes = encoded;
                }
            }
            if let Ok(field) = doc.get_dictionary_mut(id) {
                field.set("DA", Object::string_literal(bytes));
            }
        }
    }
}

// Name and number trees share the same Kids + alternating key/value layout.
fn tree_pairs<'a>(
    doc: &'a Document,
    root: &'a Dictionary,
    key: &[u8],
) -> Vec<(&'a Object, &'a Object)> {
    let mut stack = vec![root];
    let mut seen = HashSet::new();
    let mut entries = Vec::new();
    while let Some(node) = stack.pop() {
        if let Ok(kids) = node.get_deref(b"Kids", doc).and_then(Object::as_array) {
            for kid in kids {
                if let Ok(id) = kid.as_reference()
                    && seen.insert(id)
                    && let Ok(child) = doc.get_dictionary(id)
                {
                    stack.push(child);
                }
            }
        }
        if let Ok(items) = node.get_deref(key, doc).and_then(Object::as_array) {
            for [key, value] in items.as_chunks::<2>().0 {
                if let (Some(k), Some(v)) = (resolved(doc, key), resolved(doc, value)) {
                    entries.push((k, v));
                }
            }
        }
    }
    entries
}

fn named_destinations<'a>(
    doc: &'a Document,
    root: &'a Dictionary,
) -> HashMap<&'a [u8], &'a Object> {
    let mut names = HashMap::new();
    if let Ok(dests) = doc.get_dict_in_dict(root, b"Dests") {
        for (name, value) in dests {
            if let Some(value) = resolved(doc, value) {
                names.insert(name.as_slice(), value);
            }
        }
    }
    if let Ok(tree) = doc
        .get_dict_in_dict(root, b"Names")
        .and_then(|n| doc.get_dict_in_dict(n, b"Dests"))
    {
        for (name, dest) in tree_pairs(doc, tree, b"Names") {
            if let Ok(key) = name.as_str() {
                names.insert(key, dest);
            }
        }
    }
    names
}

fn destination(
    import: &Importer<'_>,
    item: &Dictionary,
    names: &HashMap<&[u8], &Object>,
) -> Option<Vec<Object>> {
    let doc = import.source;
    let target = if let Ok(dest) = item.get_deref(b"Dest", doc) {
        dest
    } else {
        let action = doc.get_dict_in_dict(item, b"A").ok()?;
        if action.get_deref(b"S", doc).ok()?.as_name().ok()? != b"GoTo" {
            return None;
        }
        action.get_deref(b"D", doc).ok()?
    };
    let target = match target {
        Object::String(key, _) | Object::Name(key) => *names.get(key.as_slice())?,
        other => other,
    };
    let target = match target {
        Object::Dictionary(d) => d.get_deref(b"D", doc).ok()?,
        other => other,
    };
    let arr = target.as_array().ok()?;
    let source = arr.first()?.as_reference().ok()?;
    let mapped = *import.ids.get(&source)?;
    if !doc.get_dictionary(source).ok()?.has_type(b"Page") {
        return None;
    }
    let kind = resolved(doc, arr.get(1)?)?.as_name().ok()?;
    let count = match kind {
        b"Fit" | b"FitB" => 0,
        b"FitH" | b"FitV" | b"FitBH" | b"FitBV" => 1,
        b"XYZ" => 3,
        b"FitR" => 4,
        _ => return None,
    };
    let mut result = vec![mapped.into(), Object::Name(kind.to_vec())];
    for i in 0..count {
        let arg = arr
            .get(i + 2)
            .and_then(|o| resolved(doc, o))
            .unwrap_or(&Object::Null);
        if !matches!(arg, Object::Integer(_) | Object::Real(_) | Object::Null) {
            return None;
        }
        result.push(arg.clone());
    }
    Some(result)
}

struct Bookmark {
    item: Dictionary,
    children: Vec<Bookmark>,
    collapsed: bool,
}

fn bookmarks(
    import: &Importer<'_>,
    parent: &Dictionary,
    names: &HashMap<&[u8], &Object>,
    seen: &mut HashSet<ObjectId>,
    depth: usize,
) -> Vec<Bookmark> {
    let doc = import.source;
    let mut list = Vec::new();
    let mut next = parent.get(b"First");
    while depth < 64
        && let Ok(id) = next.and_then(Object::as_reference)
        && seen.insert(id)
        && let Ok(node) = doc.get_dictionary(id)
    {
        next = node.get(b"Next");
        let children = bookmarks(import, node, names, seen, depth + 1);
        let Ok(title @ Object::String(..)) = node.get_deref(b"Title", doc) else {
            list.extend(children);
            continue;
        };
        let mut item = dictionary! {"Title" => title.clone()};
        if let Some(dest) = destination(import, node, names) {
            item.set("Dest", dest);
        } else if children.is_empty() {
            continue;
        }
        let collapsed = node
            .get_deref(b"Count", doc)
            .and_then(Object::as_i64)
            .is_ok_and(|n| n < 0);
        list.push(Bookmark {
            item,
            children,
            collapsed,
        });
    }
    list
}

fn write_bookmarks(
    out: &mut Document,
    parent: ObjectId,
    tree: &mut Dictionary,
    bookmarks: Vec<Bookmark>,
) -> i64 {
    let ids: Vec<_> = bookmarks.iter().map(|_| out.new_object_id()).collect();
    let mut count = ids.len() as i64;
    for (
        i,
        Bookmark {
            mut item,
            children,
            collapsed,
        },
    ) in bookmarks.into_iter().enumerate()
    {
        item.set("Parent", parent);
        if i > 0 {
            item.set("Prev", ids[i - 1]);
        } else {
            tree.set("First", ids[i]);
        }
        if let Some(&next) = ids.get(i + 1) {
            item.set("Next", next);
        } else {
            tree.set("Last", ids[i]);
        }
        if !children.is_empty() {
            let n = write_bookmarks(out, ids[i], &mut item, children);
            if collapsed {
                item.set("Count", -n);
            } else {
                count += n;
            }
        }
        out.objects.insert(ids[i], item.into());
    }
    tree.set("Count", count);
    count
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{fixture, request, run, spec};
    use lopdf::Stream;

    fn annotated(path: &Path) {
        fixture(path, false);
        let mut doc = Document::load(path).unwrap();
        let pages = doc.get_pages();
        let info = doc.add_object(dictionary! {
            "Title" => Object::string_literal("Example Document"),
            "Author" => Object::string_literal("Example Author")
        });
        doc.trailer.set("Info", info);
        let tree = doc.new_object_id();
        let first = doc.add_object(dictionary! {
            "Title" => Object::string_literal("Start"),
            "Parent" => tree,
            "Dest" => vec![Object::Reference(pages[&1]), "Fit".into()]
        });
        let last = doc.add_object(dictionary! {
            "Title" => Object::string_literal("End"),
            "Parent" => tree,
            "Prev" => first,
            "A" => dictionary! {"S" => "GoTo", "D" => "End"}
        });
        doc.get_dictionary_mut(first).unwrap().set("Next", last);
        doc.objects.insert(
            tree,
            dictionary! {
                "Type" => "Outlines", "Count" => 2, "First" => first, "Last" => last
            }
            .into(),
        );
        let metadata = doc.add_object(Stream::new(
            dictionary! {"Type" => "Metadata", "Subtype" => "XML"},
            b"<example/>".to_vec(),
        ));
        let labels = doc.add_object(dictionary! {
            "Nums" => vec![Object::Integer(0), dictionary! {"S" => "R", "St" => 6}.into()]
        });
        let tags = doc.add_object(dictionary! {"Type" => "StructTreeRoot"});
        let field = doc.add_object(dictionary! {
            "Subtype" => "Widget", "FT" => "Tx", "T" => Object::string_literal("Example"),
            "P" => pages[&3],
            "Rect" => vec![Object::Integer(0), 0.into(), 50.into(), 20.into()]
        });
        doc.get_dictionary_mut(pages[&3])
            .unwrap()
            .set("Annots", vec![Object::Reference(field)]);
        let root = doc.catalog_mut().unwrap();
        root.set(
            "AcroForm",
            dictionary! {"Fields" => vec![Object::Reference(field)]},
        );
        root.set("StructTreeRoot", tags);
        root.set("Metadata", metadata);
        root.set("Outlines", tree);
        root.set(
            "Dests",
            dictionary! {"End" => vec![Object::Reference(pages[&3]),"Fit".into()]},
        );
        root.set(
            "PageLabels",
            dictionary! {"Kids" => vec![Object::Reference(labels)]},
        );
        doc.save(path).unwrap();
    }

    fn assert_catalog(doc: &Document, destinations: &[u32], numbers: &[i64]) {
        let pages = doc.get_pages();
        let root = doc.catalog().unwrap();
        let outline = doc.get_dict_in_dict(root, b"Outlines").unwrap();
        assert_eq!(
            outline.get(b"Count").unwrap().as_i64().unwrap(),
            destinations.len() as i64
        );
        let mut cursor = outline.get(b"First");
        let mut prev = None;
        for &number in destinations {
            let id = cursor.unwrap().as_reference().unwrap();
            let item = doc.get_dictionary(id).unwrap();
            assert_eq!(item.get(b"Prev").and_then(Object::as_reference).ok(), prev);
            assert_eq!(
                item.get(b"Dest").unwrap().as_array().unwrap()[0]
                    .as_reference()
                    .unwrap(),
                pages[&number]
            );
            prev = Some(id);
            cursor = item.get(b"Next");
        }
        assert!(cursor.is_err());
        assert_eq!(
            outline.get(b"Last").and_then(Object::as_reference).ok(),
            prev
        );
        let labels = doc.get_dict_in_dict(root, b"PageLabels").unwrap();
        let ranges = tree_pairs(doc, labels, b"Nums");
        assert_eq!(ranges.len(), numbers.len());
        for (i, (key, label)) in ranges.into_iter().enumerate() {
            assert_eq!(key.as_i64().unwrap(), i as i64);
            assert_eq!(
                label
                    .as_dict()
                    .unwrap()
                    .get(b"St")
                    .unwrap()
                    .as_i64()
                    .unwrap(),
                numbers[i]
            );
        }
        let info = doc.get_dict_in_dict(&doc.trailer, b"Info").unwrap();
        assert_eq!(
            info.get(b"Title").unwrap().as_str().unwrap(),
            b"Example Document"
        );
        assert!(
            root.get_deref(b"Metadata", doc)
                .unwrap()
                .as_stream()
                .is_ok()
        );
        let form = doc.get_dict_in_dict(root, b"AcroForm").unwrap();
        let field = form.get(b"Fields").unwrap().as_array().unwrap()[0]
            .as_reference()
            .unwrap();
        let page = doc
            .get_dictionary(field)
            .unwrap()
            .get(b"P")
            .unwrap()
            .as_reference()
            .unwrap();
        assert!(pages.values().any(|&id| id == page));
    }

    #[test]
    fn merge_reorder_and_compress_preserve_metadata_and_valid_destinations() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("z.pdf");
        let b = dir.path().join("a.pdf");
        annotated(&a);
        annotated(&b);
        let merged = run(request(
            ToolMode::Merge,
            vec![spec(&a, 3, 0), spec(&b, 1, 0), spec(&a, 1, 0)],
        ));
        let doc = Document::load(merged.primary_output_path).unwrap();
        assert_catalog(&doc, &[3, 1, 2], &[8, 6, 6]);
        assert!(!doc.catalog().unwrap().has(b"StructTreeRoot"));
        let organized = run(request(
            ToolMode::Organize,
            vec![spec(&a, 3, 0), spec(&a, 1, 0), spec(&a, 2, 0)],
        ));
        let path = Path::new(&organized.primary_output_path);
        let doc = Document::load(path).unwrap();
        assert_catalog(&doc, &[2, 1], &[8, 6, 7]);
        assert!(doc.catalog().unwrap().has(b"StructTreeRoot"));
        let pages = (1..=3).map(|p| spec(path, p, 0)).collect();
        let compressed = run(request(ToolMode::Compress, pages));
        assert_catalog(
            &Document::load(compressed.primary_output_path).unwrap(),
            &[2, 1],
            &[8, 6, 7],
        );
    }

    #[test]
    fn split_filters_omitted_pages_and_handles_outline_cycles() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("split.pdf");
        annotated(&path);
        let mut doc = Document::load(&path).unwrap();
        let tree = doc
            .get_dict_in_dict(doc.catalog().unwrap(), b"Outlines")
            .unwrap();
        let last = tree.get(b"Last").unwrap().as_reference().unwrap();
        doc.get_dictionary_mut(last).unwrap().set("Next", last);
        doc.save(&path).unwrap();
        let result = run(request(ToolMode::Split, vec![spec(&path, 3, 0)]));
        assert_catalog(
            &Document::load(result.primary_output_path).unwrap(),
            &[1],
            &[8],
        );
        let result = run(request(ToolMode::Split, vec![spec(&path, 2, 0)]));
        let doc = Document::load(result.primary_output_path).unwrap();
        let root = doc.catalog().unwrap();
        assert!(!root.has(b"Outlines") && !root.has(b"AcroForm"));
    }

    #[test]
    fn merged_forms_keep_independent_fields() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.pdf");
        let b = dir.path().join("b.pdf");
        annotated(&a);
        annotated(&b);
        for (path, base, extra) in [(&a, "Helvetica", "A"), (&b, "Courier", "B")] {
            let mut doc = Document::load(path).unwrap();
            let font =
                doc.add_object(dictionary! {"Type"=>"Font", "Subtype"=>"Type1", "BaseFont"=>base});
            let resources =
                doc.add_object(dictionary! {"Font"=>dictionary! {"F"=>font,extra=>font}});
            let form = doc
                .catalog_mut()
                .unwrap()
                .get_mut(b"AcroForm")
                .unwrap()
                .as_dict_mut()
                .unwrap();
            form.set("DR", resources);
            form.set("DA", Object::string_literal("/F 11 Tf"));
            doc.save(path).unwrap();
        }
        let result = run(request(
            ToolMode::Merge,
            vec![spec(&a, 3, 0), spec(&b, 3, 0)],
        ));
        let doc = Document::load(result.primary_output_path).unwrap();
        let root = doc.catalog().unwrap();
        let form = doc.get_dict_in_dict(root, b"AcroForm").unwrap();
        let fields = form.get(b"Fields").unwrap().as_array().unwrap();
        let names: HashSet<_> = fields
            .iter()
            .map(|field| {
                let d = resolved(&doc, field).unwrap().as_dict().unwrap();
                lopdf::decode_text_string(d.get(b"T").unwrap()).unwrap()
            })
            .collect();
        assert_eq!(names.len(), 2);
        let resources = doc.get_dict_in_dict(form, b"DR").unwrap();
        let fonts = doc.get_dict_in_dict(resources, b"Font").unwrap();
        assert!(fonts.has(b"A") && fonts.has(b"B"));
        let bases: HashSet<_> = fields
            .iter()
            .map(|field| {
                let d = resolved(&doc, field).unwrap().as_dict().unwrap();
                let appearance = d.get(b"DA").unwrap().as_str().unwrap();
                let content = lopdf::content::Content::decode(appearance).unwrap();
                let key = content.operations[0].operands[0].as_name().unwrap();
                let font = doc.get_dict_in_dict(fonts, key).unwrap();
                font.get(b"BaseFont").unwrap().as_name().unwrap()
            })
            .collect();
        assert_eq!(
            bases,
            HashSet::from([b"Helvetica".as_slice(), b"Courier".as_slice()])
        );
    }
}
