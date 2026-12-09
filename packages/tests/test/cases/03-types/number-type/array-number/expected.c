#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

int main(void) {
    TSC_INIT();
    double _lit_0[] = {1.0, 2.0, 3.0};
    double *_d_1 = (double*)_tsc_arr_data_alloc(3 * sizeof(double));
    memcpy(_d_1, _lit_0, 3 * sizeof(double));
    Array_f64 nums = {.data = _d_1, .length = 3, .capacity = 3};
    tsc_out_u64((uint64_t)nums.length);
    tsc_out_ch('\n');
    tsc_array_free_f64(&nums);
    return 0;
}
