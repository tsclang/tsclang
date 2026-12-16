#include "runtime.h"

typedef struct { int _dummy; } C;

typedef struct { int32_t _state; int32_t _result; bool _done; } work_state;

static void work_poll(work_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = 5;
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; int32_t _result; bool _done; C *_this; work_state _await_0; } C_m_state;

static void C_m_poll(C_m_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = (work_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            work_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            int32_t w = self->_await_0._result;
            self->_result = w + 1;
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; int _result; bool _done;
    C c;
    C_m_state _await_0;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->c = (C){0};
            self->_await_0 = (C_m_state){0};
            self->_await_0._this = &self->c;
            self->_state = 1;
            /* fall through */
        case 1:
            C_m_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            int32_t _aw_0 = self->_await_0._result;
            tsc_out_i32(_aw_0);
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
