#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("cherry"), STR_LIT("apple"), STR_LIT("banana")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(3 * sizeof(String));
    memcpy(_d_1, _lit_0, 3 * sizeof(String));
    Array_string arr = {.data = _d_1, .length = 3, .capacity = 3};
    tsc_array_sort_string(&arr, NULL);
    tsc_out_string(arr.data[0]);
    tsc_out_ch('\n');
    tsc_out_string(arr.data[2]);
    tsc_out_ch('\n');
    tsc_array_free_string(&arr);
    return 0;
}
