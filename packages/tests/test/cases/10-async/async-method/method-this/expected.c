#include "runtime.h"

typedef struct { int32_t n; } Counter;

static Counter Counter_new(void) {
    Counter self = {0};
    self.n = 10;
    return self;
}

typedef struct { int32_t _state; int32_t _result; bool _done; Counter *_this; int32_t delta; } Counter_add_state;

static void Counter_add_poll(Counter_add_state *self) {
    switch (self->_state) {
        case 0:
            self->_this->n = (int32_t)((uint32_t)self->_this->n + (uint32_t)self->delta);
            self->_result = self->_this->n;
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; int _result; bool _done;
    Counter c;
    Counter_add_state _await_0;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->c = Counter_new();
            self->_await_0 = (Counter_add_state){0};
            self->_await_0._this = &self->c;
            self->_await_0.delta = 5;
            self->_state = 1;
            /* fall through */
        case 1:
            Counter_add_poll(&self->_await_0);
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
