#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;
typedef struct { String _keys[64]; Array_f64 _vals[64]; size_t size; } TscMap_string_array_f64;

static String _lambda_0_string(void *_env, double x) {
    return (fmod(x, 2) == 0) ? STR_LIT("even") : STR_LIT("odd");
}

static String _lambda_0_string_adapter(double _p0) {
    return _lambda_0_string(((void *)0), _p0);
}

int main(void) {
    TSC_INIT();
    double _arr_data_0[] = {1, 2, 3, 4, 5, 6};
    Array_f64 arr = (Array_f64){.data = _arr_data_0, .length = 6, .capacity = 6};
    TscMap_string_array_f64 grouped = tsc_map_group_by_f64(arr, _lambda_0_string_adapter);
    tsc_out_u64((uint64_t)grouped.size);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)grouped._vals[0].length);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)grouped._vals[1].length);
    tsc_out_ch('\n');
    return 0;
}
