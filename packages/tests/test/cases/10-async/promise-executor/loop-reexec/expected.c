#include "runtime.h"

typedef struct { bool _done; int32_t _result; bool _ok; int32_t _error; } Promise_i32;

typedef struct {
    int32_t _state; bool _done;
    Promise_i32 p;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            double i = 0;
            self->_state = 1;
            /* fall through */
case_1:
        case 1:
            if (!(i < 3)) { goto for_1_end; }
            self->p = (Promise_i32){0};
            self->p = (Promise_i32){ ._done = true, ._result = i, ._ok = true };
            int32_t v = self->p._result;
            tsc_out_i32(v);
            tsc_out_ch('\n');
for_1_cont:
            i++;
            if (!(i < 3)) { goto for_1_end; }
            self->_state = 1;
            goto case_1;
for_1_end:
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
