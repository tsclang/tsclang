#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

int main(void) {
    TSC_INIT();
    double _lit_0[] = {3, 1, 2};
    double *_d_1 = (double*)_tsc_arr_data_alloc(3 * sizeof(double));
    memcpy(_d_1, _lit_0, 3 * sizeof(double));
    Array_f64 arr = {.data = _d_1, .length = 3, .capacity = 3};
    Array_f64 sorted = tsc_array_to_sorted_f64(arr);
    tsc_out_f64((double)(sorted.data[0]));
    tsc_out_ch('\n');
    tsc_out_f64((double)(arr.data[0]));
    tsc_out_ch('\n');
    tsc_array_free_f64(&sorted);
    tsc_array_free_f64(&arr);
    return 0;
}
