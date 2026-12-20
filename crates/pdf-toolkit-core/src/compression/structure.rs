use crate::pdf_engine::Outcome;
use lopdf::{Dictionary, Document, Object, ObjectId};
use sha2::{Digest, Sha256};
use std::collections::HashMap;

fn same_dictionary(doc: &Document, left: &Dictionary, right: &Dictionary) -> bool {
    if left == right {
        return true;
    }
    // Length is derived from the bytes. Scalar format parameters can be indirect
    // even when the streams are equivalent. Preserve identity-bearing references
    // such as masks and structural parents unless their object IDs match.
    left.len() - usize::from(left.has(b"Length")) == right.len() - usize::from(right.has(b"Length"))
        && left.iter().all(|(key, value)| {
            if key == b"Length" {
                return true;
            }
            let Ok(other) = right.get(key) else {
                return false;
            };
            value == other
                || (matches!(
                    key.as_slice(),
                    b"Width"
                        | b"Height"
                        | b"BitsPerComponent"
                        | b"ColorSpace"
                        | b"Filter"
                        | b"DecodeParms"
                        | b"Decode"
                        | b"Length1"
                        | b"Length2"
                        | b"Length3"
                ) && doc
                    .dereference(value)
                    .ok()
                    .zip(doc.dereference(other).ok())
                    .is_some_and(|((_, a), (_, b))| !matches!(a, Object::Stream(_)) && a == b))
        })
}

pub(super) fn strip_and_deduplicate(
    doc: &mut Document,
    check: &dyn Fn() -> Outcome<()>,
) -> Outcome<()> {
    // A page's optional thumbnail and private editing data are independent of its painted contents.
    for id in doc.get_pages().into_values() {
        if let Ok(page) = doc.get_dictionary_mut(id) {
            page.remove(b"Thumb");
        }
    }
    // PieceInfo is also a valid resource name. Remove only recognizable
    // private editing dictionaries, never arbitrary fonts or XObjects.
    doc.traverse_objects(|object| {
        let d = match object {
            Object::Dictionary(d) => d,
            Object::Stream(s) => &mut s.dict,
            _ => return,
        };
        if d.get(b"PieceInfo")
            .and_then(Object::as_dict)
            .is_ok_and(|piece| {
                !piece.is_empty()
                    && piece.iter().all(|(_, entry)| {
                        entry
                            .as_dict()
                            .is_ok_and(|app| app.has(b"LastModified") && app.has(b"Private"))
                    })
            })
        {
            d.remove(b"PieceInfo");
        }
    });
    doc.prune_objects();

    // Only streams of the same length can match. Verify the full dictionary
    // and bytes after hashing so masks, predictors and font metrics stay distinct.
    let mut by_size: HashMap<usize, Vec<ObjectId>> = HashMap::new();
    for (&id, object) in &doc.objects {
        if let Object::Stream(s) = object
            && (s.content.len() > 2048 || s.dict.has_type(b"XObject"))
        {
            by_size.entry(s.content.len()).or_default().push(id);
        }
    }
    let mut aliases = HashMap::new();
    for group in by_size.values().filter(|ids| ids.len() > 1) {
        let mut by_hash: HashMap<[u8; 32], Vec<ObjectId>> = HashMap::new();
        for &id in group {
            check()?;
            let stream = doc.objects[&id].as_stream().map_err(|e| e.to_string())?;
            let mut digest = Sha256::new();
            for part in stream.content.chunks(1024 * 1024) {
                check()?;
                digest.update(part);
            }
            let matches = by_hash.entry(digest.finalize().into()).or_default();
            if let Some(&original) = matches.iter().find(|key| {
                doc.objects[key].as_stream().is_ok_and(|s| {
                    same_dictionary(doc, &s.dict, &stream.dict) && s.content == stream.content
                })
            }) {
                aliases.insert(id, original);
            } else {
                matches.push(id);
            }
        }
    }
    if !aliases.is_empty() {
        doc.traverse_objects(|value| {
            if let Object::Reference(id) = value
                && let Some(original) = aliases.get(id)
            {
                *id = *original;
            }
        });
        doc.prune_objects();
    }
    Ok(())
}
