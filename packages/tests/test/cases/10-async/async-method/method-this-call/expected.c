#include "runtime.h"

typedef struct { int32_t n; } C;

static C C_new(void) {
    C self = {0};
    self.n = 1;
    return self;
}

typedef struct { int32_t _state; int32_t _result; bool _done; C *_this; } C_base_state;

static void C_base_poll(C_base_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = self->_this->n;
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; int32_t _result; bool _done; C *_this; C_base_state _await_0; } C_outer_state;

static void C_outer_poll(C_outer_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = (C_base_state){0};
            self->_await_0._this = self->_this;
            self->_state = 1;
            /* fall through */
        case 1:
            C_base_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            int32_t b = self->_await_0._result;
            self->_result = b + 1;
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; int _result; bool _done;
    C c;
    C_outer_state _await_0;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->c = C_new();
            self->_await_0 = (C_outer_state){0};
            self->_await_0._this = &self->c;
            self->_state = 1;
            /* fall through */
        case 1:
            C_outer_poll(&self->_await_0);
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
