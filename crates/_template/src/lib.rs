//! The template crate. Its one problem is proving the crate shape works; a real
//! library replaces this with the smallest API that solves its own problem.
//!
//! The conventions this crate demonstrates:
//! - the logic is plain Rust, so `cargo test` runs it natively in milliseconds;
//! - only the boundary is `#[wasm_bindgen]`, so the WASM layer stays thin;
//! - the awkward input is decided, not left to NaN or a panic.

use wasm_bindgen::prelude::*;

/// Clamps a number into `[0, 1]`.
///
/// NaN maps to 0 rather than propagating: a clamp exists to keep a value inside a
/// range, and a NaN that escapes into a transform poisons a whole scene with
/// invisible geometry. A caller that needs to know about a bad input validates it
/// first.
#[wasm_bindgen]
pub fn clamp01(value: f64) -> f64 {
    if value.is_nan() {
        return 0.0;
    }
    value.clamp(0.0, 1.0)
}

/// A point in metres, Y up, matching the level manifest.
#[wasm_bindgen]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Point {
    x: f64,
    y: f64,
    z: f64,
}

#[wasm_bindgen]
impl Point {
    #[wasm_bindgen(constructor)]
    pub fn new(x: f64, y: f64, z: f64) -> Point {
        Point { x, y, z }
    }

    pub fn x(&self) -> f64 {
        self.x
    }

    pub fn y(&self) -> f64 {
        self.y
    }

    pub fn z(&self) -> f64 {
        self.z
    }

    /// Euclidean distance in metres.
    pub fn distance_to(&self, other: &Point) -> f64 {
        let dx = self.x - other.x;
        let dy = self.y - other.y;
        let dz = self.z - other.z;
        (dx * dx + dy * dy + dz * dz).sqrt()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamps_outside_the_range() {
        assert_eq!(clamp01(-0.5), 0.0);
        assert_eq!(clamp01(1.5), 1.0);
        assert_eq!(clamp01(0.25), 0.25);
    }

    #[test]
    fn maps_nan_to_zero() {
        assert_eq!(clamp01(f64::NAN), 0.0);
    }

    #[test]
    fn measures_distance_in_metres() {
        let a = Point::new(0.0, 0.0, 0.0);
        let b = Point::new(3.0, 4.0, 0.0);
        assert_eq!(a.distance_to(&b), 5.0);
    }

    #[test]
    fn distance_to_self_is_zero() {
        let a = Point::new(1.5, -2.0, 0.25);
        assert_eq!(a.distance_to(&a), 0.0);
    }
}
