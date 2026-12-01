#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

int main(void) {
    TSC_INIT();
    double _arr_data_0[] = {10, 20, 30};
    Array_f64 arr = (Array_f64){.data = _arr_data_0, .length = 3, .capacity = 3};
    tsc_out_f64((double)(tsc_array_at_f64(arr, 0)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(tsc_array_at_f64(arr, -1)));
    tsc_out_ch('\n');
    return 0;
}
