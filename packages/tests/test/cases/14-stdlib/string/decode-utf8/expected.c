#include "runtime.h"

int main(void) {
    TSC_INIT();
    uint8_t _lit_0[] = {104, 105};
    uint8_t *_d_1 = (uint8_t*)_tsc_arr_data_alloc(2 * sizeof(uint8_t));
    memcpy(_d_1, _lit_0, 2 * sizeof(uint8_t));
    Array_u8 bytes = {.data = _d_1, .length = 2, .capacity = 2};
    String s = tsc_decode_utf8(bytes);
    tsc_out_string(s);
    tsc_out_ch('\n');
    tsc_string_release(s);
    tsc_array_free_u8(&bytes);
    return 0;
}
