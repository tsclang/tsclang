#include "runtime.h"

typedef struct { TscError _base; } Err;

typedef struct { int32_t _state; int32_t _result; bool _done; } a_state;

static void a_poll(a_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = 1;
            self->_done = true;
            return;
    }
}

typedef struct { bool ok; union { int32_t value; Err error; }; } Result_i32_Err;

typedef struct { int32_t _state; Result_i32_Err _result; bool _done; } b_state;

static void b_poll(b_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = (Result_i32_Err){.ok = true, .value = 2};
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; int _result; bool _done;
    Result_i32_Err r;
    a_state _await_0;
    b_state _await_1;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = (a_state){0};
            self->_await_1 = (b_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            a_poll(&self->_await_0);
            b_poll(&self->_await_1);
            if (!self->_await_0._done || !self->_await_1._done) return;
            int32_t x = self->_await_0._result;
            self->r = self->_await_1._result;
            tsc_out_i32(x);
            tsc_out_ch('\n');
            tsc_out_bool(self->r.ok);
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
