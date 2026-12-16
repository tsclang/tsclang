#include "runtime.h"

typedef struct { bool _done; int32_t _result; bool _ok; int32_t _error; } Promise_i32;

typedef struct {
    int32_t _state; int _result; bool _done;
    Promise_i32 p;
    int32_t a;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->p = (Promise_i32){ ._done = true, ._result = (int32_t)5, ._ok = true };
            self->a = self->p._result;
            int32_t b = self->p._result;
            tsc_out_i32((int32_t)((uint32_t)self->a + (uint32_t)b));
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
