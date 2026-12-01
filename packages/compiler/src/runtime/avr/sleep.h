/* avr/sleep.h — sleep modes: real avr-libc on AVR, desktop stub otherwise.
 * Resolved through -I runtime/ even with angle brackets, so the file itself
 * dispatches (#326): on __AVR__ include_next skips this directory and picks
 * the system <avr/sleep.h>; on desktop the no-op stubs below compile. */
#pragma once
#ifdef __AVR__
#include_next <avr/sleep.h>
#else
#define SLEEP_MODE_IDLE 0
static inline void set_sleep_mode(int mode) { (void)mode; }
static inline void sleep_mode(void) {}
#endif
