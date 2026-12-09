#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("a"), STR_LIT("b"), STR_LIT("c")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(3 * sizeof(String));
    memcpy(_d_1, _lit_0, 3 * sizeof(String));
    Array_string arr = {.data = _d_1, .length = 3, .capacity = 3};
    String removed = tsc_array_remove_string(&arr, 1);
    tsc_out_string(removed);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)arr.length);
    tsc_out_ch('\n');
    Array_string cloned = tsc_array_slice_string(arr, 0, (int32_t)arr.length);
    tsc_out_u64((uint64_t)cloned.length);
    tsc_out_ch('\n');
    tsc_array_free_string(&cloned);
    tsc_string_release(removed);
    tsc_array_free_string(&arr);
    return 0;
}
