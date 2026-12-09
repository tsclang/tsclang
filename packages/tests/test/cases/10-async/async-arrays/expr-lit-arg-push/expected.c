#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int32_t grow_Array_i32(Array_i32 a) {
    tsc_array_push_i32(&a, 7);
    tsc_array_push_i32(&a, 8);
    size_t _ret_0 = a.length;
    tsc_array_free_i32(&a);
    return _ret_0;
}

typedef struct { int32_t _state; bool _done; } main_state;
static inline Array_i32 _arrlit_2(void) {
    int32_t _b_[] = {1, 2};
    int32_t *_d_ = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_, _b_, 2 * sizeof(int32_t));
    Array_i32 _r_ = {.data = _d_, .length = 2, .capacity = 2};
    return _r_;
}

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            tsc_out_i32(grow_Array_i32(_arrlit_2()));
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
