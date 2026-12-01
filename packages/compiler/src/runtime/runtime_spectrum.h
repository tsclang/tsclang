// TSClang Spectrum runtime — ZX Spectrum (z88dk / sccz80)
// Target: TSC_SPECTRUM (sccz80 C11 subset, 48KB RAM)
// usize=u16; no heap; no async; no float.
//
// Thin platform layer (#329): declares the ZX hardware, then pulls the
// shared core (runtime.h) with TSC_EMBEDDED (no heap, static strings). The
// spectrum profile points codegen at this header via runtimeHeader.
//
// Console default is honest: with -DZ88DK output goes through the z88dk
// stdio (ROM RST 10h print); otherwise it is a documented discard — bind a
// Writer via console.bind for anything else.

#pragma once
#ifndef TSCLANG_RUNTIME_SPECTRUM_H
#define TSCLANG_RUNTIME_SPECTRUM_H

#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>

#define TSC_SPECTRUM 1
#define TSC_EMBEDDED 1

// ZX Spectrum hardware registers
#define BORDER_REG (*(volatile uint8_t *)0xFE)

// Shared core: String, tsc_out_* family, Writer + console.bind, timers —
// with the z88dk / discard console branches for TSC_SPECTRUM.
#include "runtime.h"

#endif /* TSCLANG_RUNTIME_SPECTRUM_H */
