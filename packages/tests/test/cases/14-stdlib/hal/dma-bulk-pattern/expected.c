#include "runtime.h"
#include "std/hal.h"

typedef struct { TscChannel_bool *_inner; } Channel_bool;
typedef struct { bool has_value; bool value; } opt_bool;

static bool _tsc_ch_data_bool_0[1];
static TscChannel_bool _tsc_ch_ring_bool_0 = { ._data = _tsc_ch_data_bool_0, ._cap = 1 };
static Channel_bool dmaDone = { ._inner = &_tsc_ch_ring_bool_0 };

ISR(DMA_COMPLETE_vect) {
    tsc_channel_try_send_bool(dmaDone._inner, true);
}

void _tsc_main(void) {
    uint8_t _lit_0[] = {0, 0, 0, 0};
    uint8_t *_d_1 = (uint8_t*)_tsc_arr_data_alloc(4 * sizeof(uint8_t));
    memcpy(_d_1, _lit_0, 4 * sizeof(uint8_t));
    Array_u8 dmaBuf = {.data = _d_1, .length = 4, .capacity = 4};
    tsc_dma_configure(dmaBuf.data, 4);
    tsc_dma_start();
    opt_bool done = tsc_channel_try_receive_bool(dmaDone._inner);
    if (done.has_value) {
        tsc_out_str("ok\n");
    }
    tsc_array_free_u8(&dmaBuf);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
