#include "runtime.h"

typedef struct { int _dummy; } Calc;

typedef struct { int32_t _state; int32_t _result; bool _done; Calc *_this; int32_t x; } Calc_double_state;

static void Calc_double_poll(Calc_double_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = self->x * 2;
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; int _result; bool _done;
    Calc c;
    Calc_double_state _await_0;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->c = (Calc){0};
            self->_await_0 = (Calc_double_state){0};
            self->_await_0._this = &self->c;
            self->_await_0.x = 21;
            self->_state = 1;
            /* fall through */
        case 1:
            Calc_double_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            int32_t v = self->_await_0._result;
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
