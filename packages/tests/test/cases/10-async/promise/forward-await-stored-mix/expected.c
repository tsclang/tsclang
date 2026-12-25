#include "runtime.h"

typedef struct { int32_t _state; bool _done; } c_state;

static void c_poll(c_state *self) {
    switch (self->_state) {
        case 0:
            tsc_out_str("c\n");
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; bool _done; } b_state;

static void b_poll(b_state *self) {
    switch (self->_state) {
        case 0:
            tsc_out_str("b\n");
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; bool _done; b_state _await_0; c_state _await_1; } a_state;

static void a_poll(a_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = (b_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            b_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            self->_await_1 = (c_state){0};
            self->_state = 2;
            /* fall through */
        case 2:
            c_poll(&self->_await_1);
            if (!self->_await_1._done) return;
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; bool _done; a_state _await_0; } main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = (a_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            a_poll(&self->_await_0);
            if (!self->_await_0._done) return;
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
