// TSClang Genesis runtime — Sega Genesis / Mega Drive (SGDK / m68k-elf-gcc)
// Target: TSC_GENESIS (GCC m68k, C11, 64KB RAM)
//
// Thin platform layer (#329): declares the VDP/Z80 hardware, then pulls the
// shared core (runtime.h) with TSC_EMBEDDED (no heap, static strings). The
// genesis profile points codegen at this header via runtimeHeader.
//
// Console default is honest: with -DSGDK output goes to kprintf (the VDP
// debug plane); without a toolchain console the output is a documented
// discard — bind a Writer via console.bind for anything else.

#pragma once
#ifndef TSCLANG_RUNTIME_GENESIS_H
#define TSCLANG_RUNTIME_GENESIS_H

#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>

#define TSC_GENESIS 1
#define TSC_EMBEDDED 1

// VDP registers (memory-mapped I/O)
#define VDP_CTRL   (*(volatile uint16_t *)0xC00004)
#define VDP_DATA   (*(volatile uint16_t *)0xC00000)
#define Z80_BUSREQ (*(volatile uint16_t *)0xA11100)
#define Z80_RESET  (*(volatile uint16_t *)0xA11200)

// Shared core: String, tsc_out_* family, Writer + console.bind, timers —
// with the SGDK kprintf / discard console branches for TSC_GENESIS.
#include "runtime.h"

#endif /* TSCLANG_RUNTIME_GENESIS_H */
