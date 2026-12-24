#include "runtime.h"

typedef struct {
    int32_t _state; bool _done;
    Array_string arr;
} foo_state;
static inline Array_string _arrlit_1(void) {
    String _b_[] = {STR_LIT("hello"), STR_LIT("world")};
    String *_d_ = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
    memcpy(_d_, _b_, 2 * sizeof(String));
    Array_string _r_ = {.data = _d_, .length = 2, .capacity = 2};
    return _r_;
}

static void foo_poll(foo_state *self) {
    switch (self->_state) {
        case 0:
            tsc_array_free_string(&self->arr);
            self->arr = _arrlit_1();
            tsc_out_u64((uint64_t)self->arr.length);
            tsc_out_ch('\n');
            goto _cleanup;
        _cleanup:
            tsc_array_free_string(&self->arr);
            self->_done = true;
            return;
    }
}

int main(void) {
    TSC_INIT();
    return 0;
}
