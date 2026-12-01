#include "runtime.h"

typedef struct { uint16_t code; bool down; } Msg;
TSC_CHANNEL_DEF(Msg, Msg)
typedef struct { TscChannel_Msg *_inner; } Channel_Msg;
typedef struct { bool has_value; Msg value; } opt_Msg;

static Msg Msg_new(uint16_t code, bool down) {
    Msg self = {0};
    self.code = code;
    self.down = down;
    return self;
}

static inline opt_Msg tsc_channel_try_receive_Msg(TscChannel_Msg *ch) {
    opt_Msg _r_;
    _r_.has_value = false;
    _r_.value = (Msg){0};
    if (ch && ch->_len > 0) { _tsc_ch_pop_Msg(ch, &_r_.value); _r_.has_value = true; }
    return _r_;
}

int main(void) {
    TSC_INIT();
    Channel_Msg ch = { ._inner = tsc_channel_create_Msg(2) };
    tsc_channel_try_send_Msg(ch._inner, Msg_new(4, true));
    Msg m = tsc_channel_receive_Msg(ch._inner);
    if (m.down) {
        tsc_out_str("down:  ");
        tsc_out_u32((unsigned)m.code);
        tsc_out_ch('\n');
    }
    tsc_channel_try_send_Msg(ch._inner, Msg_new(5, false));
    opt_Msg r = tsc_channel_try_receive_Msg(ch._inner);
    if (r.has_value) {
        tsc_out_str("r:  ");
        tsc_out_u32((unsigned)r.value.code);
        tsc_out_ch('\n');
    }
    tsc_channel_release_Msg(ch._inner);
    return 0;
}
