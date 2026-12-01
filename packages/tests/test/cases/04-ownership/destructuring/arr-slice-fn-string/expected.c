#include "runtime.h"

Array_string takeNames_ref_Array_string(const Array_string *names) {
    return tsc_array_slice_string((*names), 1, (int32_t)(*names).length);
}

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("Alice"), STR_LIT("Bob"), STR_LIT("Carol")};
    Array_string src = {.data = _lit_0, .length = 3, .capacity = 3};
    Array_string rest = takeNames_ref_Array_string(&src);
    tsc_out_string(rest.data[0]);
    tsc_out_ch('\n');
    tsc_out_string(src.data[0]);
    tsc_out_ch('\n');
    return 0;
}
