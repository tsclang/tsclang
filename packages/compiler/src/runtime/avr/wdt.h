/* avr/wdt.h — watchdog: real avr-libc on AVR, desktop stub otherwise.
 * Same dispatch pattern as avr/sleep.h (#326): include_next picks the
 * system header on __AVR__, no-op stubs compile on desktop. */
#pragma once
#ifdef __AVR__
#include_next <avr/wdt.h>
#else
static inline void wdt_reset(void) {}
static inline void wdt_enable(int timeout) { (void)timeout; }
static inline void wdt_disable(void) {}
#endif
