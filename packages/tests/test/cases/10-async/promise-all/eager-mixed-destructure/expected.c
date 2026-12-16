#include "runtime.h"

typedef struct { int32_t _state; int32_t _result; bool _done; } b_state;

static void b_poll(b_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = 2;
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; int _result; bool _done; b_state _await_0; } main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = (b_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            b_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            int32_t x = (int32_t)1;
            int32_t y = self->_await_0._result;
            tsc_out_i32((int32_t)((uint32_t)x + (uint32_t)y));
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
