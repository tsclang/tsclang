#include "runtime.h"
#include "std/hal.h"

int main(void) {
    TSC_INIT();
    uint8_t _lit_0[] = {0x01, 0x02};
    uint8_t *_d_1 = (uint8_t*)_tsc_arr_data_alloc(2 * sizeof(uint8_t));
    memcpy(_d_1, _lit_0, 2 * sizeof(uint8_t));
    Array_u8 data = {.data = _d_1, .length = 2, .capacity = 2};
    tsc_i2c_write(0x48, data.data, data.length);
    Array_u8 rx = tsc_i2c_read(0x48, 2);
    (void)rx;
    tsc_array_free_u8(&rx);
    tsc_array_free_u8(&data);
    return 0;
}
