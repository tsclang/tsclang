#include "runtime.h"

typedef struct { int32_t _state; int32_t _result; bool _done; int32_t tag; } early_state;

static void early_poll(early_state *self) {
    switch (self->_state) {
        case 0:
            if (self->tag > 5) {
                self->_result = 0;
                self->_done = true;
                return;
            }
            self->_result = self->tag;
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; bool _done; early_state _await_0; early_state _await_1; } main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = (early_state){0};
            self->_await_0.tag = 7;
            self->_state = 1;
            /* fall through */
        case 1:
            early_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            int32_t r = self->_await_0._result;
            tsc_out_i32(r);
            tsc_out_ch('\n');
            self->_await_1 = (early_state){0};
            self->_await_1.tag = 3;
            self->_state = 2;
            /* fall through */
        case 2:
            early_poll(&self->_await_1);
            if (!self->_await_1._done) return;
            int32_t r2 = self->_await_1._result;
            tsc_out_i32(r2);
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
