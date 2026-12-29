//! The same behaviour, exercised as WASM. `cargo test` covers the logic; this file
//! proves the boundary works: that the crate builds for wasm32, that wasm-bindgen
//! exports what the TypeScript side expects, and that the values survive the trip.
//!
//! Run with `wasm-pack test --node crates/_template`.

use template_wasm::{clamp01, Point};
use wasm_bindgen_test::wasm_bindgen_test;

#[wasm_bindgen_test]
fn clamps_in_wasm() {
    assert_eq!(clamp01(-1.0), 0.0);
    assert_eq!(clamp01(2.0), 1.0);
    assert_eq!(clamp01(0.5), 0.5);
}

#[wasm_bindgen_test]
fn constructs_a_point_across_the_boundary() {
    let a = Point::new(0.0, 0.0, 0.0);
    let b = Point::new(0.0, 3.0, 4.0);
    assert_eq!(b.x(), 0.0);
    assert_eq!(b.y(), 3.0);
    assert_eq!(b.z(), 4.0);
    assert_eq!(a.distance_to(&b), 5.0);
}
