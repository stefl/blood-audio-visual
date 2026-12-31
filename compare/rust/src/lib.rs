//! The stress test from `dsp/choir.blood` in Rust, with the same exports so that `src/blood-choir.ts` can
//! load it unchanged. With `simd128` it works in 4-wide vectors, and without it in single floats.

use std::alloc::{Layout, alloc};
use std::f64::consts::PI;

const VOICES: usize = 262_144;
/// Filters move once per piece. A longer block is cut into pieces of this length.
const PIECE: usize = 128;
const TURN: f32 = 1.0 / 2_147_483_648.0;
/// D minor, spread over five octaves, as semitones above D1.
const NOTES: [f64; 16] = [0.0, 12.0, 12.0, 19.0, 24.0, 24.0, 27.0, 31.0, 36.0, 36.0, 39.0, 43.0, 48.0, 48.0, 51.0, 55.0];

#[cfg(target_feature = "simd128")]
mod lanes {
    use core::arch::wasm32::*;
    use core::ops::{Add, Div, Mul, Sub};

    pub const LANES: usize = 4;
    /// Sets of lanes worked on at once: the fastest of 2, 4 and 8, or within 2% of it.
    pub const SETS: usize = 4;

    #[derive(Clone, Copy)]
    pub struct F(v128);
    #[derive(Clone, Copy)]
    pub struct I(v128);

    impl F {
        #[inline(always)]
        pub fn splat(x: f32) -> F { F(f32x4_splat(x)) }
        #[inline(always)]
        pub fn load(from: &[f32]) -> F { let from: &[f32; LANES] = from[..LANES].try_into().unwrap(); F(unsafe { v128_load(from.as_ptr().cast()) }) }
        #[inline(always)]
        pub fn store(self, to: &mut [f32]) { let to: &mut [f32; LANES] = (&mut to[..LANES]).try_into().unwrap(); unsafe { v128_store(to.as_mut_ptr().cast(), self.0) } }
        #[inline(always)]
        pub fn abs(self) -> F { F(f32x4_abs(self.0)) }
    }
    impl I {
        #[inline(always)]
        pub fn load(from: &[i32]) -> I { let from: &[i32; LANES] = from[..LANES].try_into().unwrap(); I(unsafe { v128_load(from.as_ptr().cast()) }) }
        #[inline(always)]
        pub fn store(self, to: &mut [i32]) { let to: &mut [i32; LANES] = (&mut to[..LANES]).try_into().unwrap(); unsafe { v128_store(to.as_mut_ptr().cast(), self.0) } }
        #[inline(always)]
        pub fn wrapping_add(self, other: I) -> I { I(i32x4_add(self.0, other.0)) }
        #[inline(always)]
        pub fn to_f32(self) -> F { F(f32x4_convert_i32x4(self.0)) }
    }
    impl Add for F { type Output = F; #[inline(always)] fn add(self, o: F) -> F { F(f32x4_add(self.0, o.0)) } }
    impl Sub for F { type Output = F; #[inline(always)] fn sub(self, o: F) -> F { F(f32x4_sub(self.0, o.0)) } }
    impl Mul for F { type Output = F; #[inline(always)] fn mul(self, o: F) -> F { F(f32x4_mul(self.0, o.0)) } }
    impl Div for F { type Output = F; #[inline(always)] fn div(self, o: F) -> F { F(f32x4_div(self.0, o.0)) } }
}

#[cfg(not(target_feature = "simd128"))]
mod lanes {
    use core::ops::{Add, Div, Mul, Sub};

    pub const LANES: usize = 1;
    /// Voices worked on at once: the fastest of 2, 4 and 8.
    pub const SETS: usize = 4;

    #[derive(Clone, Copy)]
    pub struct F(f32);
    #[derive(Clone, Copy)]
    pub struct I(i32);

    impl F {
        #[inline(always)]
        pub fn splat(x: f32) -> F { F(x) }
        #[inline(always)]
        pub fn load(from: &[f32]) -> F { F(from[0]) }
        #[inline(always)]
        pub fn store(self, to: &mut [f32]) { to[0] = self.0 }
        #[inline(always)]
        pub fn abs(self) -> F { F(self.0.abs()) }
    }
    impl I {
        #[inline(always)]
        pub fn load(from: &[i32]) -> I { I(from[0]) }
        #[inline(always)]
        pub fn store(self, to: &mut [i32]) { to[0] = self.0 }
        #[inline(always)]
        pub fn wrapping_add(self, other: I) -> I { I(self.0.wrapping_add(other.0)) }
        #[inline(always)]
        pub fn to_f32(self) -> F { F(self.0 as f32) }
    }
    impl Add for F { type Output = F; #[inline(always)] fn add(self, o: F) -> F { F(self.0 + o.0) } }
    impl Sub for F { type Output = F; #[inline(always)] fn sub(self, o: F) -> F { F(self.0 - o.0) } }
    impl Mul for F { type Output = F; #[inline(always)] fn mul(self, o: F) -> F { F(self.0 * o.0) } }
    impl Div for F { type Output = F; #[inline(always)] fn div(self, o: F) -> F { F(self.0 / o.0) } }
}

use lanes::{F, I, LANES, SETS};

pub struct Choir {
    /// `LANES` numbers for every sample of the piece, added together at the end.
    mix_l: [f32; PIECE * LANES],
    mix_r: [f32; PIECE * LANES],
    /// A whole turn is 2^32, so the oscillators wrap by overflow.
    phase: [i32; VOICES],
    step: [i32; VOICES],
    lfo: [i32; VOICES],
    lfo_step: [i32; VOICES],
    ic1: [f32; VOICES],
    ic2: [f32; VOICES],
    cutoff: [f32; VOICES],
    gain_l: [f32; VOICES],
    gain_r: [f32; VOICES],
    level: f32,
    glide: f32,
}

/// One set of voices, held in registers while they sing.
#[derive(Clone, Copy)]
struct Set {
    phase: I,
    step: I,
    ic1: F,
    ic2: F,
    g: F,
    a1: F,
    a2: F,
    gain_l: F,
    gain_r: F,
}

impl Set {
    /// The next sample: a sawtooth through a state-variable low-pass.
    #[inline(always)]
    fn tick(&mut self) -> F {
        self.phase = self.phase.wrapping_add(self.step);
        let saw = self.phase.to_f32() * F::splat(TURN);
        let v1 = self.a1 * self.ic1 + self.a2 * (saw - self.ic2);
        let v2 = self.ic2 + self.g * v1;
        self.ic1 = v1 + v1 - self.ic1;
        self.ic2 = v2 + v2 - self.ic2;
        v2
    }
}

impl Choir {
    /// Tunes every voice for `rate` Hz.
    fn setup(&mut self, rate: f32) {
        let hz = f64::from(rate);
        let mut seed: u32 = 1;
        let mut unit = || {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            f64::from(seed >> 8) / 16_777_216.0
        };
        for v in 0..VOICES {
            let cents = (unit() - 0.5) * 24.0;
            self.phase[v] = ((unit() - 0.5) * 4_294_967_294.0) as i32;
            self.lfo[v] = ((unit() - 0.5) * 4_294_967_294.0) as i32;
            let sweep = 0.05 + unit() * 0.3;
            let pan = unit() * PI * 0.5;
            let pitch = 36.708 * ((NOTES[v & 15] + cents / 100.0) / 12.0 * 2f64.ln()).exp();
            self.step[v] = (pitch / hz * 4_294_967_296.0) as i32;
            self.lfo_step[v] = (sweep * PIECE as f64 / hz * 4_294_967_296.0) as i32;
            self.cutoff[v] = (PI * (pitch * 4.0 + 200.0).min(5000.0) / hz) as f32;
            self.gain_l[v] = pan.cos() as f32;
            self.gain_r[v] = pan.sin() as f32;
        }
        self.glide = (1.0 - (-1.0 / (0.02 * hz)).exp()) as f32;
    }

    /// Loads the voices from `v` on, and moves their filters on by one piece.
    #[inline(always)]
    fn wake(&mut self, v: usize) -> Set {
        let sweep = I::load(&self.lfo[v..]).wrapping_add(I::load(&self.lfo_step[v..]));
        sweep.store(&mut self.lfo[v..]);
        let bend = (sweep.to_f32() * F::splat(TURN)).abs() * F::splat(1.2) + F::splat(0.4);
        let g = F::load(&self.cutoff[v..]) * bend;
        let a1 = F::splat(1.0) / (F::splat(1.0) + g * (g + F::splat(0.7)));
        Set {
            phase: I::load(&self.phase[v..]),
            step: I::load(&self.step[v..]),
            ic1: F::load(&self.ic1[v..]),
            ic2: F::load(&self.ic2[v..]),
            g,
            a1,
            a2: g * a1,
            gain_l: F::load(&self.gain_l[v..]),
            gain_r: F::load(&self.gain_r[v..]),
        }
    }

    /// Several sets of voices for `n` samples, added to the mix. Each filter waits for its own last
    /// sample, so working on more sets at once keeps the processor busy meanwhile.
    fn group(&mut self, v: usize, n: usize) {
        /// Every set gets a variable of its own. A loop over an array of them stays in memory, at half the speed.
        macro_rules! sing_together {
            ($($at:literal $set:ident)*) => {
                $(let mut $set = self.wake(v + $at * LANES);)*
                let mixes = self.mix_l.chunks_exact_mut(LANES).zip(self.mix_r.chunks_exact_mut(LANES));
                for (l, r) in mixes.take(n) {
                    let (mut left, mut right) = (F::load(l), F::load(r));
                    $(
                        let out = $set.tick();
                        left = left + out * $set.gain_l;
                        right = right + out * $set.gain_r;
                    )*
                    left.store(l);
                    right.store(r);
                }
                $(self.rest(v + $at * LANES, $set);)*
            };
        }
        sing_together!(0 a 1 b 2 c 3 d);
    }

    #[inline(always)]
    fn rest(&mut self, v: usize, set: Set) {
        set.phase.store(&mut self.phase[v..]);
        set.ic1.store(&mut self.ic1[v..]);
        set.ic2.store(&mut self.ic2[v..]);
    }

    /// Adds the first `voices` voices, rounded down to a multiple of 16, to a block of any length.
    fn sing(&mut self, voices: usize, left: &mut [f32], right: &mut [f32]) {
        let count = voices.min(VOICES) & !15;
        if count == 0 {
            self.level = 0.0;
            return;
        }
        let target = 0.5 / (count as f32 + 16.0).sqrt();
        self.level = self.level.min(target);
        for (left, right) in left.chunks_mut(PIECE).zip(right.chunks_mut(PIECE)) {
            self.mix_l.fill(0.0);
            self.mix_r.fill(0.0);
            for v in (0..count).step_by(LANES * SETS) {
                self.group(v, left.len());
            }
            let mixes = self.mix_l.chunks_exact(LANES).zip(self.mix_r.chunks_exact(LANES));
            for ((left, right), (l, r)) in left.iter_mut().zip(right).zip(mixes) {
                self.level += (target - self.level) * self.glide;
                *left += l.iter().sum::<f32>() * self.level;
                *right += r.iter().sum::<f32>() * self.level;
            }
        }
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn blood_alloc(bytes: usize, align: usize) -> *mut u8 {
    unsafe { alloc(Layout::from_size_align(bytes, align).unwrap()) }
}
#[unsafe(no_mangle)]
pub extern "C" fn an_choir_bytes() -> usize { size_of::<Choir>() }

/// # Safety
/// `choir` must point to `an_choir_bytes()` zeroed bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn an_choir_init(choir: *mut Choir, rate: f32) { unsafe { (*choir).setup(rate) } }

/// # Safety
/// `choir` must have been set up, and both blocks must be valid and separate.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn an_choir(choir: *mut Choir, voices: usize, left: *mut f32, left_len: usize, right: *mut f32, right_len: usize) {
    unsafe { (*choir).sing(voices, std::slice::from_raw_parts_mut(left, left_len), std::slice::from_raw_parts_mut(right, right_len)) }
}

// The page also asks its module for an analyser. These stand in for it, so the page can run this module
// as it is. The real one takes about 0.3% of the audio thread's time.
#[unsafe(no_mangle)]
pub extern "C" fn an_state_bytes() -> usize { 256 }
#[unsafe(no_mangle)]
pub extern "C" fn an_init(_state: usize, _rate: f32) {}
#[unsafe(no_mangle)]
pub extern "C" fn an_process(_left: usize, _left_len: usize, _right: usize, _right_len: usize, _state: usize) -> u32 { 0 }
