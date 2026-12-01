#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("a"), STR_LIT("b"), STR_LIT("c")};
    Array_string arr = {.data = _lit_0, .length = 3, .capacity = 3};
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
    return 0;
}
