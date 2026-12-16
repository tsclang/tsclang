#include "runtime.h"

typedef struct { bool _done; int32_t _result; bool _ok; int32_t _error; } Promise_i32;

typedef struct {
    int32_t _state; bool _done;
    Promise_i32 p;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->p = (Promise_i32){0};
            if (true) {
            self->p = (Promise_i32){ ._done = true, ._result = 1, ._ok = true };
            } else {
            self->p = (Promise_i32){ ._done = true, ._result = 2, ._ok = true };
            }
            int32_t v = self->p._result;
            tsc_out_i32(v);
            tsc_out_ch('\n');
            self->_done = true;
            return;
    }
}

int main(void) {
    TSC_INIT();
    main_state _main_sm = {0};
    while (!_main_sm._done) {
        main_poll(&_main_sm);
    }
    return 0;
}
