#include "runtime.h"
#include "std/avr.h"

int main(void) {
    TSC_INIT();
    tsc_avr_serial_begin(9600);
    tsc_avr_serial_write_str(STR_LIT("poll:"));
    if (tsc_avr_serial_available()) {
        uint8_t b = tsc_avr_serial_read();
        (void)b;
        tsc_out_str("got ");
        tsc_out_u32((unsigned)b);
        tsc_out_ch('\n');
    } else {
        tsc_out_str("empty-rx\n");
    }
    return 0;
}
