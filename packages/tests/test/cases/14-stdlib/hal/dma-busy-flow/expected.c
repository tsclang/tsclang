#include "runtime.h"
#include "std/hal.h"

void _tsc_main(void) {
    uint8_t _lit_0[] = {1, 2, 3, 4};
    uint8_t *_d_1 = (uint8_t*)_tsc_arr_data_alloc(4 * sizeof(uint8_t));
    memcpy(_d_1, _lit_0, 4 * sizeof(uint8_t));
    Array_u8 buf = {.data = _d_1, .length = 4, .capacity = 4};
    tsc_dma_configure(buf.data, 4);
    tsc_dma_start();
    if (tsc_dma_busy()) {
        tsc_out_str("busy\n");
    } else {
        tsc_out_str("done\n");
    }
    tsc_array_free_u8(&buf);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
