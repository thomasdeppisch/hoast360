// SN3D to N3D: the stream's normalisation into the one the rest of the chain expects.
//
// The programme arrives as AmbiX, ACN order with SN3D normalisation (RFC 8486
// 3.1). The binaural filters in irs/ are N3D: expanded against the KU100
// head (TH Koeln, Lebedev 2702) in real spherical harmonics, every order of
// every filter set sits within 0.8 dB of the N3D coefficients from 400 Hz to
// 1.6 kHz, and would sit 4.8, 7.0, 8.5 and 9.5 dB higher for SN3D. The zoom matrix
// (HoastZoom.js) and the decoder's cardioid fallback (0.5/sqrt(3) on Y) are
// N3D as well. Without this stage orders 1 to 4 reached the decoder that much
// too weak. Method, scripts and results:
// https://github.com/mormegil6/ambisonic-box/tree/main/studies/normalisation
//
// N3D = SN3D * sqrt(2n + 1) for a channel of order n, and ACN channel c has
// order floor(sqrt(c)). One GainNode per channel, constant. The rotator works
// within each order, so this stage gives the same result before or after it;
// it sits after it, before the zoom and the decoder.

export function n3dGain(acn) {
    return Math.sqrt(2 * Math.floor(Math.sqrt(acn)) + 1);
}

export default class AmbisonicNormalisation {
    constructor(audioCtx, order) {
        this.ctx = audioCtx;
        this.order = order;
        this.nCh = (order + 1) * (order + 1);
        this.in = this.ctx.createChannelSplitter(this.nCh);
        this.out = this.ctx.createChannelMerger(this.nCh);
        this.gains = [];
        for (let c = 0; c < this.nCh; c++) {
            const g = this.ctx.createGain();
            g.gain.value = n3dGain(c);
            this.in.connect(g, c);
            g.connect(this.out, 0, c);
            this.gains.push(g);
        }
    }
}
