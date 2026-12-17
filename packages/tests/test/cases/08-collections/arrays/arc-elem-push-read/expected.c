#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; String name; } Node;
typedef struct { Node * *data; size_t length; size_t capacity; } Array_Node__;

#define tsc_array_free_Node__(arr) do { Array_Node__ *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) { if (_a_->data[_i_]) { Node_free(_a_->data[_i_]); tsc_arc_release(_a_->data[_i_]); }; } if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Node__(arr, ...) do { Array_Node__ *_a_ = (arr); Node * _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Node **)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Node *)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static Node Node_new(String n) {
    Node self = {0};
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static void Node_free(Node *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

void probe(void) {
    Node *solo = tsc_arc_alloc(sizeof(Node));
    *solo = Node_new(STR_LIT("ctrl"));
    solo->_refcount = 1;
    Array_Node__ kids = {.data = NULL, .length = 0, .capacity = 0};
    Node *_tsc_arc_0 = tsc_arc_alloc(sizeof(Node));
    *_tsc_arc_0 = Node_new(STR_LIT("a"));
    _tsc_arc_0->_refcount = 1;
    tsc_array_push_Node__(&kids, _tsc_arc_0);
    Node *second = tsc_arc_alloc(sizeof(Node));
    *second = Node_new(STR_LIT("b"));
    second->_refcount = 1;
    tsc_array_push_Node__(&kids, (second && tsc_arc_retain(second), second));
    tsc_out_string(kids.data[0]->name);
    tsc_out_ch('\n');
    tsc_out_string(kids.data[1]->name);
    tsc_out_ch('\n');
    tsc_out_string(second->name);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)kids.length);
    tsc_out_ch('\n');
    Node_free(second); tsc_arc_release(second);
    tsc_array_free_Node__(&kids);
    Node_free(solo); tsc_arc_release(solo);
}

int main(void) {
    TSC_INIT();
    (void)printf("before_arcs=%u before_strs=%u\n", (unsigned)tsc_debug_live_arcs(), (unsigned)tsc_debug_live_strings());
    probe();
    (void)printf("after_arcs=%u after_strs=%u\n", (unsigned)tsc_debug_live_arcs(), (unsigned)tsc_debug_live_strings());
    return 0;
}
