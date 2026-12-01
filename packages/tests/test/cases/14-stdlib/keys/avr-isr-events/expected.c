#include "runtime.h"
#include "std/keys.h"

typedef struct { TscChannel_KeyEvent *_inner; } Channel_KeyEvent;
typedef struct { bool has_value; KeyEvent value; } opt_KeyEvent;

static KeyEvent _tsc_ch_data_KeyEvent_0[8];
static TscChannel_KeyEvent _tsc_ch_ring_KeyEvent_0 = { ._data = _tsc_ch_data_KeyEvent_0, ._cap = 8 };
static Channel_KeyEvent events = { ._inner = &_tsc_ch_ring_KeyEvent_0 };

ISR(PCINT0_vect) {
    KeyEvent ev = { .code = KeyCode_KeyA, .key = 97, .mods = 0, .down = true };
    tsc_channel_try_send_KeyEvent(events._inner, ev);
}

void _tsc_main(void) {
    int32_t n = 0;
    while (n < 2) {
        opt_KeyEvent ev = tsc_channel_try_receive_KeyEvent(events._inner);
        if (ev.has_value) {
            n = (int32_t)((uint32_t)n + (uint32_t)1);
            tsc_out_u32((unsigned)ev.value.code);
            tsc_out_ch(' ');
            tsc_out_bool(ev.value.down);
            tsc_out_ch('\n');
        }
    }
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
