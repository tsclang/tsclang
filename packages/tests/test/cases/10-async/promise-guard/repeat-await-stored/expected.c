#include "runtime.h"

typedef struct { int32_t _state; int32_t _result; bool _done; } a_state;

static void a_poll(a_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = 1;
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; bool _done;
    int32_t v1;
    a_state _await_0;
    bool _aw_started_0;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            if (!self->_aw_started_0) {
                self->_await_0 = (a_state){0};
                self->_aw_started_0 = true;
            }
            self->_state = 1;
            /* fall through */
        case 1:
            a_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            self->v1 = self->_await_0._result;
            if (!self->_aw_started_0) {
                self->_await_0 = (a_state){0};
                self->_aw_started_0 = true;
            }
            self->_state = 2;
            /* fall through */
        case 2:
            a_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            int32_t v2 = self->_await_0._result;
            tsc_out_i32((int32_t)((uint32_t)self->v1 + (uint32_t)v2));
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
