#include "runtime.h"

typedef struct { bool _done; int32_t _result; bool _ok; int32_t _error; } Promise_i32;

typedef struct {
    int32_t _state; bool _done;
    Promise_i32 p;
    Promise_i32 a;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->p = (Promise_i32){0};
            self->p = (Promise_i32){ ._done = true, ._result = 9, ._ok = true };
            self->a = self->p;
            int32_t v = self->a._result;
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
