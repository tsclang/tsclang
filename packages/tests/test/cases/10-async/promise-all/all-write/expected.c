#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

#define tsc_array_set_len_checked_i32(arr, idx, val) do { \
    Array_i32 *_a_ = (arr); int32_t _i_ = (idx); \
    if (_i_ < 0 || (size_t)_i_ >= _a_->length) { \
        fprintf(stderr, "panic[E405]: array index %d out of bounds for write (length %u)\n", _i_, (unsigned)_a_->length); exit(1); } \
    int32_t _v_ = (val); \
    if ((size_t)_i_ < _a_->length) { } \
    _a_->data[_i_] = _v_; \
} while(0)

typedef struct { int32_t _state; int32_t _result; bool _done; } a_state;

static void a_poll(a_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = 1;
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; int32_t _result; bool _done; } b_state;

static void b_poll(b_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = 2;
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; int _result; bool _done;
    int32_t r_data[2];
    Array_i32 r;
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
            self->r_data[0] = self->_await_0._result;
            self->r_data[1] = self->_await_1._result;
            self->r = (Array_i32){.data = self->r_data, .length = 2, .capacity = 0};
            { int32_t _tsc_tmp = 3; tsc_array_set_len_checked_i32(&self->r, 0, _tsc_tmp); }
            tsc_out_i32(self->r.data[0]);
            tsc_out_ch('\n');
            goto _cleanup;
        _cleanup:
            tsc_array_free_i32(&self->r);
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
