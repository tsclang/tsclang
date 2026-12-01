#include "runtime.h"
#include "std/avr.h"

int main(void) {
    TSC_INIT();
    tsc_avr_serial_begin(9600);
    tsc_avr_serial_write_str(STR_LIT("hello"));
    uint8_t _lit_0[] = {65, 66};
    Array_u8 bytes = {.data = _lit_0, .length = 2, .capacity = 2};
    tsc_avr_serial_write((bytes).data, (bytes).length);
    if (tsc_avr_serial_available()) {
        tsc_out_str("rx-not-empty\n");
    } else {
        tsc_out_str("empty-rx\n");
    }
    return 0;
}
