#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

typedef struct { int32_t _state; int32_t _result; bool _done; } getValue_state;

static void getValue_poll(getValue_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = 42;
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; bool _done;
    Array_i32 arr;
    getValue_state _await_0;
} foo_state;
static inline Array_i32 _arrlit_1(void) {
    int32_t _b_[] = {10, 20, 30};
    int32_t *_d_ = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_, _b_, 3 * sizeof(int32_t));
    Array_i32 _r_ = {.data = _d_, .length = 3, .capacity = 3};
    return _r_;
}

static void foo_poll(foo_state *self) {
    switch (self->_state) {
        case 0:
            tsc_array_free_i32(&self->arr);
            self->arr = _arrlit_1();
            self->_await_0 = (getValue_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            getValue_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            int32_t x = self->_await_0._result;
            tsc_out_u64((uint64_t)self->arr.length);
            tsc_out_ch('\n');
            tsc_out_i32(x);
            tsc_out_ch('\n');
            goto _cleanup;
        _cleanup:
            tsc_array_free_i32(&self->arr);
            self->_done = true;
            return;
    }
}

int main(void) {
    TSC_INIT();
    return 0;
}
