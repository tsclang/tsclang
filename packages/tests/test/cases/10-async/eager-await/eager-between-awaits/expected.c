#include "runtime.h"

typedef struct { int32_t _state; int32_t _result; bool _done; } work_state;

static void work_poll(work_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = (int32_t)21;
            self->_done = true;
            return;
    }
}

typedef struct { bool _done; double _result; bool _ok; double _error; } Promise_f64;

typedef struct {
    int32_t _state; int _result; bool _done;
    int32_t a;
    Promise_f64 p;
    double e;
    work_state _await_0;
    work_state _await_1;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = (work_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            work_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            self->a = self->_await_0._result;
            self->p = (Promise_f64){ ._done = true, ._result = self->a + 1, ._ok = true };
            self->e = self->p._result;
            self->_await_1 = (work_state){0};
            self->_state = 2;
            /* fall through */
        case 2:
            work_poll(&self->_await_1);
            if (!self->_await_1._done) return;
            int32_t b = self->_await_1._result;
            tsc_out_f64((double)(self->a + self->e + b));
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
