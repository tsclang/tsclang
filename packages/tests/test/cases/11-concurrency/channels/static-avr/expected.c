#include "runtime.h"

TSC_CHANNEL_DEF(uint8_t, u8)
typedef struct { TscChannel_u8 *_inner; } Channel_u8;

static uint8_t _tsc_ch_data_u8_0[4];
static TscChannel_u8 _tsc_ch_ring_u8_0 = { ._data = _tsc_ch_data_u8_0, ._cap = 4 };
static inline opt_u8 tsc_channel_try_receive_u8(TscChannel_u8 *ch) {
    opt_u8 _r_;
    _r_.has_value = false;
    _r_.value = (uint8_t){0};
    if (ch && ch->_len > 0) { _tsc_ch_pop_u8(ch, &_r_.value); _r_.has_value = true; }
    return _r_;
}

int main(void) {
    TSC_INIT();
    Channel_u8 ch = { ._inner = &_tsc_ch_ring_u8_0 };
    tsc_channel_try_send_u8(ch._inner, 7);
    tsc_channel_try_send_u8(ch._inner, 9);
    opt_u8 a = tsc_channel_try_receive_u8(ch._inner);
    if (a.has_value) {
        tsc_out_u32((unsigned)a.value);
        tsc_out_ch('\n');
    }
    tsc_out_u32((uint32_t)tsc_channel_length_u8(ch._inner));
    tsc_out_ch('\n');
    return 0;
}
