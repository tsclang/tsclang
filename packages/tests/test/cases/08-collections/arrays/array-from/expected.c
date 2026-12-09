#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;
typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    double _lit_0[] = {1, 2, 3};
    double *_d_1 = (double*)_tsc_arr_data_alloc(3 * sizeof(double));
    memcpy(_d_1, _lit_0, 3 * sizeof(double));
    Array_f64 src = {.data = _d_1, .length = 3, .capacity = 3};
    Array_i32 copy = tsc_array_cast_f64_i32(src);
    tsc_out_u64((uint64_t)copy.length);
    tsc_out_ch('\n');
    tsc_out_i32(copy.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(copy.data[2]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&copy);
    tsc_array_free_f64(&src);
    return 0;
}
