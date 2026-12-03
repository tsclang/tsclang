#include "runtime.h"

typedef struct { int32_t _state; double _result; bool _done; } getTotal_state;

static void getTotal_poll(getTotal_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = 42;
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; bool _done; TscSleepAwaitable _await_0; getTotal_state _await_1; } main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = tsc_sleep_awaitable(10);
            self->_state = 1;
            /* fall through */
        case 1:
            tsc_sleep_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            tsc_out_str("body\n");
            self->_await_1 = (getTotal_state){0};
            self->_state = 2;
            /* fall through */
        case 2:
            getTotal_poll(&self->_await_1);
            if (!self->_await_1._done) return;
            double t = self->_await_1._result;
            tsc_out_str("t ");
            tsc_out_f64((double)(t));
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
