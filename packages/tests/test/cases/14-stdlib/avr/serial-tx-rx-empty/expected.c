#include "runtime.h"
#include "std/avr.h"

int main(void) {
    TSC_INIT();
    tsc_avr_serial_begin(9600);
    tsc_avr_serial_write_str(STR_LIT("hello"));
    uint8_t _lit_0[] = {65, 66};
    uint8_t *_d_1 = (uint8_t*)_tsc_arr_data_alloc(2 * sizeof(uint8_t));
    memcpy(_d_1, _lit_0, 2 * sizeof(uint8_t));
    Array_u8 bytes = {.data = _d_1, .length = 2, .capacity = 2};
    tsc_avr_serial_write((bytes).data, (bytes).length);
    if (tsc_avr_serial_available()) {
        tsc_out_str("rx-not-empty\n");
    } else {
        tsc_out_str("empty-rx\n");
    }
    tsc_array_free_u8(&bytes);
    return 0;
}
