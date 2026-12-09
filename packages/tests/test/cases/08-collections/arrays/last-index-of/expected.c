#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

int main(void) {
    TSC_INIT();
    double _lit_0[] = {1, 2, 3, 2, 1};
    double *_d_1 = (double*)_tsc_arr_data_alloc(5 * sizeof(double));
    memcpy(_d_1, _lit_0, 5 * sizeof(double));
    Array_f64 arr = {.data = _d_1, .length = 5, .capacity = 5};
    tsc_out_i32((int)tsc_array_last_index_of_f64(arr, 2));
    tsc_out_ch('\n');
    tsc_out_i32((int)tsc_array_last_index_of_f64(arr, 99));
    tsc_out_ch('\n');
    tsc_array_free_f64(&arr);
    return 0;
}
