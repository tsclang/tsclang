#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

int main(void) {
    TSC_INIT();
    double _lit_0[] = {1, 2, 3};
    double *_d_1 = (double*)_tsc_arr_data_alloc(3 * sizeof(double));
    memcpy(_d_1, _lit_0, 3 * sizeof(double));
    Array_f64 arr = {.data = _d_1, .length = 3, .capacity = 3};
    Array_f64 arr2 = tsc_array_with_f64(arr, 1, 99);
    tsc_out_f64((double)(arr2.data[1]));
    tsc_out_ch('\n');
    tsc_out_f64((double)(arr.data[1]));
    tsc_out_ch('\n');
    tsc_array_free_f64(&arr2);
    tsc_array_free_f64(&arr);
    return 0;
}
