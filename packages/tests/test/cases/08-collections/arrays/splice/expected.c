#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

int main(void) {
    TSC_INIT();
    double _lit_0[] = {1, 2, 3, 4, 5};
    double *_d_1 = (double*)_tsc_arr_data_alloc(5 * sizeof(double));
    memcpy(_d_1, _lit_0, 5 * sizeof(double));
    Array_f64 arr = {.data = _d_1, .length = 5, .capacity = 5};
    Array_f64 removed = tsc_array_splice_f64(&arr, 1, 2, 10, 20);
    tsc_out_u64((uint64_t)arr.length);
    tsc_out_ch('\n');
    tsc_out_f64((double)(arr.data[1]));
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)removed.length);
    tsc_out_ch('\n');
    tsc_array_free_f64(&removed);
    tsc_array_free_f64(&arr);
    return 0;
}
