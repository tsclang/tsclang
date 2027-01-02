#include "runtime.h"
#include "std/hal.h"

int main(void) {
    TSC_INIT();
    tsc_i2c_begin();
    uint8_t _lit_1[] = {0x01, 0x02};
    uint8_t *_d_2 = (uint8_t*)_tsc_arr_data_alloc(2 * sizeof(uint8_t));
    memcpy(_d_2, _lit_1, 2 * sizeof(uint8_t));
    Array_u8 _arrlit_3 = {.data = _d_2, .length = 2, .capacity = 2};
    tsc_i2c_write(0x48, _arrlit_3.data, _arrlit_3.length);
    Array_u8 rx = tsc_i2c_read(0x48, 2);
    (void)rx;
    tsc_i2c_write(0x50, rx.data, rx.length);
    Array_u8 _tsc_i2c_buf_4 = tsc_i2c_read(0x48, 2);
    tsc_i2c_write(0x50, _tsc_i2c_buf_4.data, _tsc_i2c_buf_4.length);
    tsc_array_free_u8(&rx);
    return 0;
}
