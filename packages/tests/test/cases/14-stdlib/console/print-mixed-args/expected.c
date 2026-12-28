#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 2 * sizeof(int32_t));
    Array_i32 a = {.data = _d_1, .length = 2, .capacity = 2};
    tsc_out_str("x: ");
    tsc_out_str(a.length > 0 ? "[ " : "[");
    for (size_t _p_i2 = 0; _p_i2 < a.length; _p_i2++) {
        if (_p_i2 > 0) { tsc_out_str(", "); }
        tsc_out_i32(a.data[_p_i2]);
    }
    tsc_out_str(a.length > 0 ? " ]" : "]");
    tsc_out_ch('\n');
    tsc_array_free_i32(&a);
    return 0;
}
