#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("x"), STR_LIT("y")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
    memcpy(_d_1, _lit_0, 2 * sizeof(String));
    Array_string arr = {.data = _d_1, .length = 2, .capacity = 2};
    Array_string arr2 = tsc_array_flat_string(arr);
    tsc_out_u64((uint64_t)arr2.length);
    tsc_out_ch('\n');
    tsc_array_free_string(&arr2);
    tsc_array_free_string(&arr);
    return 0;
}
