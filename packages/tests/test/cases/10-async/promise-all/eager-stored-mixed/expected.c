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

typedef struct { bool _done; int32_t _result; bool _ok; int32_t _error; } Promise_i32;

typedef struct {
    int32_t _state; int _result; bool _done;
    Promise_i32 p;
    Promise_i32 q;
    b_state _await_0;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->p = (Promise_i32){ ._done = true, ._result = (int32_t)7, ._ok = true };
            self->q = self->p;
            self->_await_0 = (b_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            b_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            int32_t x = self->p._result;
            int32_t y = self->q._result;
            int32_t z = self->_await_0._result;
            tsc_out_i32((int32_t)((uint32_t)(int32_t)((uint32_t)x + (uint32_t)y) + (uint32_t)z));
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
