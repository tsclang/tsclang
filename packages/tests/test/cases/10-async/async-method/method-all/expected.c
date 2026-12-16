#include "runtime.h"

typedef struct { int _dummy; } C;
typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

typedef struct { int32_t _state; int32_t _result; bool _done; C *_this; int32_t x; } C_m_state;

static void C_m_poll(C_m_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = self->x + 1;
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; int32_t _result; bool _done; int32_t x; } f_state;

static void f_poll(f_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = self->x;
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; int _result; bool _done;
    C c;
    int32_t vals_data[2];
    Array_i32 vals;
    C_m_state _await_0;
    f_state _await_1;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->c = (C){0};
            self->_await_0 = (C_m_state){0};
            self->_await_0._this = &self->c;
            self->_await_0.x = 1;
            self->_await_1 = (f_state){0};
            self->_await_1.x = 2;
            self->_state = 1;
            /* fall through */
        case 1:
            C_m_poll(&self->_await_0);
            f_poll(&self->_await_1);
            if (!self->_await_0._done || !self->_await_1._done) return;
            self->vals_data[0] = self->_await_0._result;
            self->vals_data[1] = self->_await_1._result;
            self->vals = (Array_i32){.data = self->vals_data, .length = 2, .capacity = 0};
            tsc_out_i32((int32_t)((uint32_t)self->vals.data[0] + (uint32_t)self->vals.data[1]));
            tsc_out_ch('\n');
            goto _cleanup;
        _cleanup:
            tsc_array_free_i32(&self->vals);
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
