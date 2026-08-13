#![allow(clippy::all)]
#![allow(dead_code)]

pub fn u64_as_string<S: serde::Serializer>(v: &u64, s: S) -> Result<S::Ok, S::Error> {
    s.serialize_str(&v.to_string())
}

pub fn string_as_u64<'de, D: serde::Deserializer<'de>>(d: D) -> Result<u64, D::Error> {
    use serde::Deserialize;
    let s = String::deserialize(d)?;
    s.parse().map_err(serde::de::Error::custom)
}

include!(concat!(env!("OUT_DIR"), "/rustplus.rs"));
