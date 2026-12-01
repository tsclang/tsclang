/*
 * TSClang NES runtime — cc65 / 6502 target (#329)
 * Thin platform layer: declares the NES hardware (PPU/APU/joystick MMIO),
 * then pulls the shared core (runtime.h) compiled for NES — TSC_EMBEDDED
 * selects the no-heap String branch, TSC_NES the frame-counter clock and the
 * PPU warm-up init. The nes profile points codegen at this header via
 * runtimeHeader, so generated C includes it instead of runtime.h.
 *
 * Constraints (vs desktop):
 *   - No heap: String literals + the core's static str pool
 *   - No stdout: console output is an honest documented discard — bind a
 *     Writer (PPU text) via console.bind (PLAN-IO 7.3)
 *   - No RTC: performance.now() counts NMI frames (~16.67ms each)
 *   - usize = uint16_t (6502 address space)
 *   - Stack: 256 bytes (page 1); keep recursion minimal
 *   - cc65: no _Noreturn (guarded in the core), no vsnprintf
 */

#pragma once
#ifndef TSCLANG_RUNTIME_NES_H
#define TSCLANG_RUNTIME_NES_H

#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>

#define TSC_NES 1
#define TSC_EMBEDDED 1

/* -------------------------------------------------------------------------
 * NES Memory-Mapped I/O registers ($2000–$401F).
 * Declared BEFORE the core include: the core's TSC_NES branch of _tsc_init
 * (PPU warm-up) reads PPU_STATUS. Use via: PPU_CTRL = 0x80;
 * ------------------------------------------------------------------------- */
#define PPU_CTRL    (*(volatile uint8_t*)0x2000)  /* PPUCTRL   W  */
#define PPU_MASK    (*(volatile uint8_t*)0x2001)  /* PPUMASK   W  */
#define PPU_STATUS  (*(volatile uint8_t*)0x2002)  /* PPUSTATUS R  */
#define OAM_ADDR    (*(volatile uint8_t*)0x2003)  /* OAMADDR   W  */
#define OAM_DATA    (*(volatile uint8_t*)0x2004)  /* OAMDATA   RW */
#define PPU_SCROLL  (*(volatile uint8_t*)0x2005)  /* PPUSCROLL W  (2x write) */
#define PPU_ADDR    (*(volatile uint8_t*)0x2006)  /* PPUADDR   W  (2x write) */
#define PPU_DATA    (*(volatile uint8_t*)0x2007)  /* PPUDATA   RW */
#define OAM_DMA     (*(volatile uint8_t*)0x4014)  /* OAMDMA    W  */
#define APU_SQ1_VOL (*(volatile uint8_t*)0x4000)
#define APU_SQ1_SWP (*(volatile uint8_t*)0x4001)
#define APU_SQ1_LO  (*(volatile uint8_t*)0x4002)
#define APU_SQ1_HI  (*(volatile uint8_t*)0x4003)
#define APU_SQ2_VOL (*(volatile uint8_t*)0x4004)
#define APU_SQ2_SWP (*(volatile uint8_t*)0x4005)
#define APU_SQ2_LO  (*(volatile uint8_t*)0x4006)
#define APU_SQ2_HI  (*(volatile uint8_t*)0x4007)
#define APU_TRI_LIN (*(volatile uint8_t*)0x4008)
#define APU_TRI_LO  (*(volatile uint8_t*)0x400A)
#define APU_TRI_HI  (*(volatile uint8_t*)0x400B)
#define APU_NOISE_V (*(volatile uint8_t*)0x400C)
#define APU_NOISE_P (*(volatile uint8_t*)0x400E)
#define APU_NOISE_L (*(volatile uint8_t*)0x400F)
#define APU_STATUS  (*(volatile uint8_t*)0x4015)
#define APU_FRAME   (*(volatile uint8_t*)0x4017)
#define JOY1        (*(volatile uint8_t*)0x4016)
#define JOY2        (*(volatile uint8_t*)0x4017)

/* -------------------------------------------------------------------------
 * Controller button masks — exported to the language via std/nes
 * ------------------------------------------------------------------------- */
#define PAD_A      0x80
#define PAD_B      0x40
#define PAD_SELECT 0x20
#define PAD_START  0x10
#define PAD_UP     0x08
#define PAD_DOWN   0x04
#define PAD_LEFT   0x02
#define PAD_RIGHT  0x01

/* -------------------------------------------------------------------------
 * Shared core: String, the tsc_out_ and tsc_err print family, Writer with
 * console.bind, timers, panic/throw — with the TSC_EMBEDDED (no heap) and
 * TSC_NES (frame clock, PPU warm-up in TSC_INIT) branches active.
 * ------------------------------------------------------------------------- */
#include "runtime.h"

/* -------------------------------------------------------------------------
 * Read controller state (strobe + read 8 bits). Exported to the language
 * via std/nes as readJoy1()/readJoy2() — the first retro input (#329).
 * ------------------------------------------------------------------------- */
static inline uint8_t nes_read_joy(volatile uint8_t *joy) {
    uint8_t r = 0;
    JOY1 = 1; JOY1 = 0;
    for (uint8_t i = 0; i < 8; i++) {
        r = (uint8_t)((r << 1) | (*joy & 1));
    }
    return r;
}
#define readJoy1() nes_read_joy(&JOY1)
#define readJoy2() nes_read_joy(&JOY2)

#endif /* TSCLANG_RUNTIME_NES_H */
