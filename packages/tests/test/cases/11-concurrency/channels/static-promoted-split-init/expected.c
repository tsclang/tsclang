#include "runtime.h"

typedef struct { TscChannel_i32 *_inner; } Channel_i32;

static Channel_i32 ch = {0};

void send_i32(int32_t v) {
    tsc_channel_send_i32(ch._inner, v);
}

void _tsc_main(void) {
    send_i32(42);
    tsc_out_i32(tsc_channel_receive_i32(ch._inner));
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    ch = (Channel_i32){ ._inner = tsc_channel_create_i32(4) };
    _tsc_main();
    return 0;
}
