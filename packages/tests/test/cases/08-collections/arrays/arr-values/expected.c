#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

int main(void) {
    TSC_INIT();
    double _arr_data_0[] = {1, 2, 3};
    Array_f64 arr = (Array_f64){.data = _arr_data_0, .length = 3, .capacity = 3};
    Array_f64 v = tsc_array_values_f64(arr);
    tsc_out_u64((uint64_t)v.length);
    tsc_out_ch('\n');
    tsc_out_f64((double)(v.data[0]));
    tsc_out_ch('\n');
    tsc_out_f64((double)(v.data[2]));
    tsc_out_ch('\n');
    return 0;
}
